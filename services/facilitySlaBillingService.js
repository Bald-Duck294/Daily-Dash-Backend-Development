import prisma from "../config/prismaClient.mjs";
import RBACFilterService from "../utils/rbacFilterService.js";
import {
  DEFAULT_SCORE_BANDS,
  DEFAULT_FREQUENCY_BANDS,
  calculateCalibratedAllocations,
} from "./facilitySlaBudgetService.js";
import {
  getTokensForUsers,
  sendPushNotification,
} from "./slaPenaltyNotificationService.js";
import { dispatchNotification } from "./notificationService.js";

const round2 = (num) => Math.round((Number(num) + Number.EPSILON) * 100) / 100;

const toDateKey = (dateInput) => {
  const d = new Date(dateInput);
  // Shift to IST (+05:30) so late-night/early-morning cleanings map to the Indian calendar day
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
};

const countInclusiveDays = (startStr, endStr) => {
  const start = new Date(`${startStr}T00:00:00.000Z`);
  const end = new Date(`${endStr}T00:00:00.000Z`);
  const diffMs = end.getTime() - start.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)) + 1);
};

/**
 * Evaluates Pillar 1 (Average AI Hygiene Score Band %)
 */
export function evaluateScoreBand(avgScore, scoreBands = DEFAULT_SCORE_BANDS) {
  if (avgScore === null || avgScore === undefined || Number.isNaN(avgScore)) {
    return { payoutPct: 100, tier: "Unscored (Neutral)" };
  }
  const sorted = [...scoreBands].sort(
    (a, b) => Number(b.minScore) - Number(a.minScore),
  );
  for (const band of sorted) {
    if (avgScore >= Number(band.minScore)) {
      return {
        payoutPct: Number(band.payoutPct),
        tier: band.tier || `>= ${band.minScore}`,
      };
    }
  }
  const lowest = sorted[sorted.length - 1] || { payoutPct: 80, tier: "Poor" };
  return {
    payoutPct: Number(lowest.payoutPct),
    tier: lowest.tier || "Poor",
  };
}

/**
 * Evaluates Pillar 2 (Cleaning Frequency % + Pro-Rata Rule) independently of Pillar 1.
 */
export function evaluateWashroomPayout({
  daysCleaned,
  requiredDays,
  avgScore,
  scoreBands = DEFAULT_SCORE_BANDS,
  frequencyBands = DEFAULT_FREQUENCY_BANDS,
  capAt100Percent = false,
}) {
  const frequencyPct =
    requiredDays > 0
      ? Math.min(100, (daysCleaned / requiredDays) * 100)
      : daysCleaned > 0
        ? 100
        : 0;

  if (daysCleaned === 0 || requiredDays === 0) {
    return {
      frequencyPct: round2(frequencyPct),
      scoreBandPct: 0,
      scoreTier: "No Cleaning",
      freqRuleType: "STOPPED",
      freqDeductionPct: 100,
      finalPayablePct: 0,
    };
  }

  const { payoutPct: scoreBandPct, tier: scoreTier } = evaluateScoreBand(
    avgScore,
    scoreBands,
  );

  const proRataCutoff = Number(frequencyBands.proRataCutoffPct ?? 50);
  const fullMin = Number(frequencyBands.fullMinPct ?? 95);
  const minorMin = Number(frequencyBands.minorMinPct ?? 80);
  const minorDed = Number(frequencyBands.minorDeductionPct ?? 5);
  const moderateMin = Number(frequencyBands.moderateMinPct ?? 50);
  const moderateDed = Number(frequencyBands.moderateDeductionPct ?? 10);

  let freqRuleType = "FULL_COMPLIANCE";
  let freqDeductionPct = 0;
  let finalPayablePct = scoreBandPct;

  if (frequencyPct < proRataCutoff) {
    freqRuleType = "PRO_RATA";
    const ratio = daysCleaned / requiredDays;
    finalPayablePct = scoreBandPct * ratio;
    freqDeductionPct = round2(scoreBandPct - finalPayablePct);
  } else if (frequencyPct >= fullMin) {
    freqRuleType = "FULL_COMPLIANCE";
    freqDeductionPct = 0;
    finalPayablePct = scoreBandPct;
  } else if (frequencyPct >= minorMin) {
    freqRuleType = "MINOR_MISSED";
    freqDeductionPct = minorDed;
    finalPayablePct = Math.max(0, scoreBandPct - minorDed);
  } else if (frequencyPct >= moderateMin) {
    freqRuleType = "MODERATE_MISSED";
    freqDeductionPct = moderateDed;
    finalPayablePct = Math.max(0, scoreBandPct - moderateDed);
  }

  if (capAt100Percent && finalPayablePct > 100) {
    finalPayablePct = 100;
  }

  return {
    frequencyPct: round2(frequencyPct),
    scoreBandPct: round2(scoreBandPct),
    scoreTier,
    freqRuleType,
    freqDeductionPct: round2(freqDeductionPct),
    finalPayablePct: round2(finalPayablePct),
  };
}

/**
 * Computes the live Shadow Bill / Facility SLA Financial Dashboard for a company & date range.
 */
export async function computeFacilityShadowBill({
  companyId,
  facilityCompanyId = null,
  contractId = null,
  startDate,
  endDate,
  user,
  overrideShadowMode = null,
}) {
  const companyBigInt = BigInt(companyId);
  const locationFilter = await RBACFilterService.getLocationFilter(user);

  // 1. Resolve active contract (or build a virtual ₹100 Shadow Mode contract)
  let contract = null;
  if (contractId) {
    contract = await prisma.facility_sla_contracts.findFirst({
      where: { id: BigInt(contractId), company_id: companyBigInt, deleted_at: null },
      include: { budget_allocations: true },
    });
  } else {
    contract = await prisma.facility_sla_contracts.findFirst({
      where: {
        company_id: companyBigInt,
        deleted_at: null,
        is_active: true,
        ...(facilityCompanyId
          ? { facility_company_id: BigInt(facilityCompanyId) }
          : {}),
      },
      orderBy: { created_at: "desc" },
      include: { budget_allocations: true },
    });
  }

  const isShadowMode =
    overrideShadowMode !== null
      ? Boolean(overrideShadowMode)
      : contract
        ? contract.is_shadow_mode
        : true;

  const scoreBands = Array.isArray(contract?.score_bands)
    ? contract.score_bands
    : DEFAULT_SCORE_BANDS;
  const frequencyBands =
    contract?.frequency_bands && typeof contract.frequency_bands === "object"
      ? contract.frequency_bands
      : DEFAULT_FREQUENCY_BANDS;
  const capAt100Percent = Boolean(contract?.cap_at_100_percent ?? false);
  const requireCompletedForScore = Boolean(
    contract?.require_completed_for_score ?? true,
  );
  const allocationMode = contract?.allocation_mode || "PER_WASHROOM";

  // 2. Fetch accessible washrooms
  const locations = await prisma.locations.findMany({
    where: {
      company_id: companyBigInt,
      deleted_at: null,
      ...locationFilter,
      ...(facilityCompanyId
        ? { facility_company_id: BigInt(facilityCompanyId) }
        : contract?.facility_company_id
          ? { facility_company_id: contract.facility_company_id }
          : {}),
    },
    select: {
      id: true,
      name: true,
      city: true,
      type_id: true,
      facility_company_id: true,
      location_types: { select: { name: true } },
    },
    orderBy: { name: "asc" },
  });

  const locationIds = locations.map((l) => l.id);
  const totalPeriodDays = countInclusiveDays(startDate, endDate);

  if (locationIds.length === 0) {
    return {
      contract: contract
        ? {
            id: contract.id.toString(),
            name: contract.name,
            is_shadow_mode: isShadowMode,
            allocation_mode: allocationMode,
            total_monthly_budget: Number(contract.total_monthly_budget),
            cap_at_100_percent: capAt100Percent,
          }
        : null,
      period: { startDate, endDate, totalPeriodDays },
      isShadowMode,
      kpis: {
        totalBilled: 0,
        netPayable: 0,
        payablePct: 0,
        totalDeducted: 0,
        deductedPct: 0,
        stoppedCount: 0,
        proRataCount: 0,
        activeWashroomsCount: 0,
        totalWashroomsCount: 0,
        avgHygieneScore: null,
      },
      waterfall: {
        totalBilled: 0,
        stoppedDeduction: 0,
        prorataDeduction: 0,
        missedDaysDeduction: 0,
        lowScoreDeduction: 0,
        scoreIncentives: 0,
        netPayable: 0,
      },
      lineItems: [],
    };
  }

  // 3. Budget allocations
  const existingAllocByLoc = new Map(
    (contract?.budget_allocations || []).map((a) => [
      a.location_id.toString(),
      a,
    ]),
  );

  const rawAllocations = locations.map((loc) => {
    const existing = existingAllocByLoc.get(loc.id.toString());
    return {
      location_id: loc.id,
      manual_budget: existing?.manual_budget ?? null,
      seat_count: existing?.seat_count ?? 1,
      urinal_count: existing?.urinal_count ?? 0,
      basin_count: existing?.basin_count ?? 0,
      area_sqft: existing?.area_sqft ?? null,
      block_name: existing?.block_name ?? loc.location_types?.name ?? null,
      is_active: existing?.is_active ?? true,
    };
  });

  const calibratedList = calculateCalibratedAllocations({
    allocations: rawAllocations,
    totalMonthlyBudget: contract ? Number(contract.total_monthly_budget) : 0,
    allocationMode,
    isShadowMode,
  });
  const budgetByLoc = new Map(
    calibratedList.map((a) => [a.location_id.toString(), a]),
  );

  // 4. Exclusion days in period
  const startDt = new Date(`${startDate}T00:00:00.000Z`);
  const endDt = new Date(`${endDate}T23:59:59.999Z`);

  const exclusions = await prisma.washroom_exclusion_days.findMany({
    where: {
      company_id: companyBigInt,
      location_id: { in: locationIds },
      exclusion_date: { gte: startDt, lte: endDt },
    },
    select: { location_id: true, exclusion_date: true },
  });

  const exclusionsByLoc = new Map();
  for (const ex of exclusions) {
    const key = ex.location_id.toString();
    if (!exclusionsByLoc.has(key)) exclusionsByLoc.set(key, new Set());
    exclusionsByLoc.get(key).add(ex.exclusion_date.toISOString().slice(0, 10));
  }

  // 5. Cleaning reviews in period (with IST window buffer)
  const queryStart = new Date(startDt.getTime() - 6 * 60 * 60 * 1000);
  const queryEnd = new Date(endDt.getTime() + 6 * 60 * 60 * 1000);

  const reviews = await prisma.cleaner_review.findMany({
    where: {
      company_id: companyBigInt,
      location_id: { in: locationIds },
      created_at: { gte: queryStart, lte: queryEnd },
      ...(requireCompletedForScore ? { status: "completed" } : {}),
    },
    select: {
      location_id: true,
      score: true,
      created_at: true,
      status: true,
    },
  });

  const reviewsByLoc = new Map();
  for (const rev of reviews) {
    if (!rev.location_id || !rev.created_at) continue;
    const dateKey = toDateKey(rev.created_at);
    if (dateKey < startDate || dateKey > endDate) continue;

    const locKey = rev.location_id.toString();
    if (!reviewsByLoc.has(locKey)) {
      reviewsByLoc.set(locKey, { days: new Set(), scores: [], totalTasks: 0 });
    }
    const bucket = reviewsByLoc.get(locKey);
    bucket.days.add(dateKey);
    bucket.totalTasks += 1;
    if (rev.score !== null && rev.score !== undefined && !Number.isNaN(Number(rev.score))) {
      bucket.scores.push(Number(rev.score));
    }
  }

  // 6. Evaluate each washroom & accumulate Waterfall
  let totalBilled = 0;
  let stoppedDeduction = 0;
  let prorataDeduction = 0;
  let missedDaysDeduction = 0;
  let lowScoreDeduction = 0;
  let scoreIncentives = 0;
  let netPayable = 0;

  let stoppedCount = 0;
  let proRataCount = 0;
  const activeScores = [];

  const lineItems = locations.map((loc) => {
    const locKey = loc.id.toString();
    const alloc = budgetByLoc.get(locKey);
    const allocatedBudget = isShadowMode ? 100 : Number(alloc?.calibrated_budget ?? 0);

    const excludedDays = exclusionsByLoc.get(locKey)?.size || 0;
    const requiredDays = Math.max(0, totalPeriodDays - excludedDays);

    const revBucket = reviewsByLoc.get(locKey);
    const daysCleaned = revBucket ? revBucket.days.size : 0;
    const avgScore =
      revBucket && revBucket.scores.length > 0
        ? round2(
            revBucket.scores.reduce((a, b) => a + b, 0) /
              revBucket.scores.length,
          )
        : null;

    if (daysCleaned > 0 && avgScore !== null) {
      activeScores.push(avgScore);
    }

    const evalRes = evaluateWashroomPayout({
      daysCleaned,
      requiredDays,
      avgScore,
      scoreBands,
      frequencyBands,
      capAt100Percent,
    });

    const payableAmount = round2(allocatedBudget * (evalRes.finalPayablePct / 100));
    const netDelta = round2(payableAmount - allocatedBudget);
    const deductedAmount = netDelta < 0 ? round2(Math.abs(netDelta)) : 0;
    const incentiveAmount = netDelta > 0 ? round2(netDelta) : 0;

    totalBilled = round2(totalBilled + allocatedBudget);
    netPayable = round2(netPayable + payableAmount);

    if (evalRes.freqRuleType === "STOPPED") {
      stoppedCount += 1;
      stoppedDeduction = round2(stoppedDeduction + allocatedBudget);
    } else if (evalRes.freqRuleType === "PRO_RATA") {
      proRataCount += 1;
      // Split between score impact and pro-rata impact cleanly
      const proRataLoss = round2(allocatedBudget - payableAmount);
      if (proRataLoss >= 0) {
        prorataDeduction = round2(prorataDeduction + proRataLoss);
      } else {
        scoreIncentives = round2(scoreIncentives + Math.abs(proRataLoss));
      }
    } else {
      // Regular rule: attribute score band vs frequency deduction
      const scoreDiffPct = evalRes.scoreBandPct - 100;
      if (scoreDiffPct > 0) {
        const gainAmt = round2(allocatedBudget * (scoreDiffPct / 100));
        scoreIncentives = round2(scoreIncentives + gainAmt);
      } else if (scoreDiffPct < 0) {
        const lowLoss = round2(allocatedBudget * (Math.abs(scoreDiffPct) / 100));
        lowScoreDeduction = round2(lowScoreDeduction + lowLoss);
      }

      if (evalRes.freqDeductionPct > 0) {
        const freqLoss = round2(allocatedBudget * (evalRes.freqDeductionPct / 100));
        missedDaysDeduction = round2(missedDaysDeduction + freqLoss);
      }
    }

    return {
      location_id: locKey,
      location_name: loc.name,
      zone_name: loc.location_types?.name || null,
      block_name: alloc?.block_name || loc.location_types?.name || null,
      seat_count: alloc?.seat_count ?? 1,
      urinal_count: alloc?.urinal_count ?? 0,
      area_sqft: alloc?.area_sqft ?? null,
      allocated_budget: allocatedBudget,
      required_days: requiredDays,
      excluded_days: excludedDays,
      days_cleaned: daysCleaned,
      total_tasks: revBucket?.totalTasks || 0,
      frequency_pct: evalRes.frequencyPct,
      avg_score: avgScore,
      score_band_pct: evalRes.scoreBandPct,
      score_tier: evalRes.scoreTier,
      freq_rule_type: evalRes.freqRuleType,
      freq_deduction_pct: evalRes.freqDeductionPct,
      final_payable_pct: evalRes.finalPayablePct,
      payable_amount: payableAmount,
      deducted_amount: deductedAmount,
      incentive_amount: incentiveAmount,
    };
  });

  const totalDeducted = round2(Math.max(0, totalBilled - netPayable));
  const payablePct = totalBilled > 0 ? round2((netPayable / totalBilled) * 100) : 0;
  const deductedPct = totalBilled > 0 ? round2((totalDeducted / totalBilled) * 100) : 0;
  const avgHygieneScore =
    activeScores.length > 0
      ? round2(activeScores.reduce((a, b) => a + b, 0) / activeScores.length)
      : null;

  return {
    contract: contract
      ? {
          id: contract.id.toString(),
          name: contract.name,
          is_shadow_mode: isShadowMode,
          allocation_mode: allocationMode,
          total_monthly_budget: Number(contract.total_monthly_budget),
          cap_at_100_percent: capAt100Percent,
          score_bands: scoreBands,
          frequency_bands: frequencyBands,
        }
      : {
          id: null,
          name: "Default Shadow Bill (₹100 / Washroom)",
          is_shadow_mode: true,
          allocation_mode: "PER_WASHROOM",
          total_monthly_budget: locations.length * 100,
          cap_at_100_percent: false,
          score_bands: scoreBands,
          frequency_bands: frequencyBands,
        },
    period: { startDate, endDate, totalPeriodDays },
    isShadowMode,
    kpis: {
      totalBilled,
      netPayable,
      payablePct,
      totalDeducted,
      deductedPct,
      stoppedCount,
      proRataCount,
      activeWashroomsCount: locations.length - stoppedCount,
      totalWashroomsCount: locations.length,
      avgHygieneScore,
    },
    waterfall: {
      totalBilled,
      stoppedDeduction,
      prorataDeduction,
      missedDaysDeduction,
      lowScoreDeduction,
      scoreIncentives,
      netPayable,
    },
    lineItems,
  };
}

/**
 * Persists an immutable monthly bill snapshot + per-washroom line items.
 */
export async function finalizeMonthlyBill({
  companyId,
  facilityCompanyId = null,
  contractId = null,
  startDate,
  endDate,
  user,
  overrideShadowMode = null,
}) {
  const result = await computeFacilityShadowBill({
    companyId,
    facilityCompanyId,
    contractId,
    startDate,
    endDate,
    user,
    overrideShadowMode,
  });

  const disputeDeadline = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const bill = await prisma.facility_monthly_bills.create({
    data: {
      contract_id: result.contract?.id ? BigInt(result.contract.id) : null,
      company_id: BigInt(companyId),
      facility_company_id: facilityCompanyId ? BigInt(facilityCompanyId) : null,
      period_start: new Date(`${startDate}T00:00:00.000Z`),
      period_end: new Date(`${endDate}T00:00:00.000Z`),
      is_shadow_mode: result.isShadowMode,
      total_billed: result.waterfall.totalBilled,
      stopped_deduction: result.waterfall.stoppedDeduction,
      prorata_deduction: result.waterfall.prorataDeduction,
      missed_days_deduction: result.waterfall.missedDaysDeduction,
      low_score_deduction: result.waterfall.lowScoreDeduction,
      score_incentives: result.waterfall.scoreIncentives,
      net_payable: result.waterfall.netPayable,
      dispute_deadline: disputeDeadline,
      adjusted_net_payable: result.waterfall.netPayable,
      generated_by: user?.id ? BigInt(user.id) : null,
      line_items: {
        create: result.lineItems.map((item) => ({
          location_id: BigInt(item.location_id),
          location_name: item.location_name,
          allocated_budget: item.allocated_budget,
          required_days: item.required_days,
          excluded_days: item.excluded_days,
          days_cleaned: item.days_cleaned,
          frequency_pct: item.frequency_pct,
          avg_score: item.avg_score,
          score_band_pct: item.score_band_pct,
          freq_rule_type: item.freq_rule_type,
          freq_deduction_pct: item.freq_deduction_pct,
          final_payable_pct: item.final_payable_pct,
          payable_amount: item.payable_amount,
          deducted_amount: item.deducted_amount,
          incentive_amount: item.incentive_amount,
          adjusted_payable_amount: item.payable_amount,
        })),
      },
    },
    include: { line_items: true },
  });

  // Fire-and-forget push notification to respective Facility Admins (role_id = 8)
  notifyFacilityAdminsOnBillFinalized({
    companyId,
    facilityCompanyId,
    billId: bill.id.toString(),
    startDate,
    endDate,
    netPayable: result.waterfall.netPayable,
    totalDeducted: result.kpis.totalDeducted,
    lineItems: result.lineItems,
  }).catch((err) => {
    console.error("[FACILITY_SLA] Facility admin notification error:", err);
  });

  return {
    billId: bill.id.toString(),
    ...result,
  };
}

/**
 * Sends FCM push notifications to Facility Admins (role_id = 8) associated with
 * the finalized bill's facility_company_id (or all facility companies in the bill).
 */
export async function notifyFacilityAdminsOnBillFinalized({
  companyId,
  facilityCompanyId = null,
  billId,
  startDate,
  endDate,
  netPayable,
  totalDeducted,
  lineItems = [],
}) {
  const companyBigInt = BigInt(companyId);

  let targetFacilityIds = [];
  if (facilityCompanyId) {
    targetFacilityIds = [BigInt(facilityCompanyId)];
  } else if (lineItems.length > 0) {
    const locIds = lineItems.map((i) => BigInt(i.location_id));
    const locs = await prisma.locations.findMany({
      where: {
        id: { in: locIds },
        facility_company_id: { not: null },
      },
      select: { facility_company_id: true },
    });
    targetFacilityIds = [
      ...new Set(locs.map((l) => l.facility_company_id.toString())),
    ].map((id) => BigInt(id));
  }

  if (targetFacilityIds.length === 0) return { notifiedUsers: 0, sentTokens: 0 };

  const facilityAdmins = await prisma.users.findMany({
    where: {
      company_id: companyBigInt,
      role_id: 8,
      facility_company_id: { in: targetFacilityIds },
      deleted_at: null,
    },
    select: { id: true, fcm_token: true },
  });

  if (facilityAdmins.length === 0) return { notifiedUsers: 0, sentTokens: 0 };

  const title = "Monthly Penalty Bill Issued";
  const body = `Bill #${billId} (${startDate} to ${endDate}) is issued. Net Payable: Rs. ${Number(netPayable || 0).toFixed(2)}, Deducted: Rs. ${Number(totalDeducted || 0).toFixed(2)}. Review or raise disputes within 7 days.`;
  const dispatchRes = await dispatchNotification({
    companyId,
    userIds: facilityAdmins.map((u) => u.id.toString()),
    category: "sla_penalty",
    title,
    body,
    linkUrl: `/sla-billing?companyId=${companyId}`,
    metadata: {
      type: "FACILITY_BILL_FINALIZED",
      bill_id: String(billId),
      period_start: String(startDate),
      period_end: String(endDate),
    },
  });

  return {
    notifiedUsers: facilityAdmins.length,
    sentTokens: dispatchRes.pushed,
    persisted: dispatchRes.persisted,
  };
}
