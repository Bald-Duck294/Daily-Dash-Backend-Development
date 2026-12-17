import prisma from "../config/prismaClient.mjs";
import { dispatchNotification } from "./notificationService.js";

export const DISPUTE_CATEGORIES = new Set([
  "UNLOGGED_EXCLUSION",
  "AI_SCORE_CHALLENGE",
  "SHARED_ACCESS_BLOCKED",
  "BUDGET_MISMATCH",
  "OTHER",
]);

export const DISPUTE_RESOLUTIONS = new Set([
  "APPROVED_FULL",
  "APPROVED_PARTIAL",
  "REJECTED",
]);

const OPEN_DISPUTE_STATUSES = ["OPEN", "UNDER_REVIEW"];

const round2 = (val) => Math.round((Number(val) + Number.EPSILON) * 100) / 100;

export const serializeDispute = (d) => ({
  id: d.id.toString(),
  company_id: d.company_id.toString(),
  facility_company_id: d.facility_company_id
    ? d.facility_company_id.toString()
    : null,
  facility_company_name: d.facility_company?.name || null,
  bill_id: d.bill_id.toString(),
  line_item_id: d.line_item_id ? d.line_item_id.toString() : null,
  location_id: d.location_id ? d.location_id.toString() : null,
  location_name: d.line_item?.location_name || d.location?.name || null,
  dispute_scope: d.dispute_scope,
  reason_category: d.reason_category,
  description: d.description,
  evidence_urls: Array.isArray(d.evidence_urls) ? d.evidence_urls : [],
  requested_exclusion_dates: Array.isArray(d.requested_exclusion_dates)
    ? d.requested_exclusion_dates
    : [],
  disputed_amount: Number(d.disputed_amount || 0),
  waived_amount: Number(d.waived_amount || 0),
  status: d.status,
  raised_by: d.raised_by.toString(),
  raised_at: d.raised_at,
  reviewed_by: d.reviewed_by ? d.reviewed_by.toString() : null,
  reviewed_at: d.reviewed_at,
  reviewer_notes: d.reviewer_notes || null,
  bill_period_start: d.bill?.period_start
    ? d.bill.period_start.toISOString().slice(0, 10)
    : null,
  bill_period_end: d.bill?.period_end
    ? d.bill.period_end.toISOString().slice(0, 10)
    : null,
  bill_status: d.bill?.status || null,
});

export const serializeBill = (b) => ({
  id: b.id.toString(),
  contract_id: b.contract_id ? b.contract_id.toString() : null,
  contract_name: b.contract?.name || null,
  company_id: b.company_id.toString(),
  facility_company_id: b.facility_company_id
    ? b.facility_company_id.toString()
    : null,
  facility_company_name: b.facility_company?.name || "All Contractors",
  period_start: b.period_start.toISOString().slice(0, 10),
  period_end: b.period_end.toISOString().slice(0, 10),
  is_shadow_mode: b.is_shadow_mode,
  total_billed: Number(b.total_billed),
  stopped_deduction: Number(b.stopped_deduction),
  prorata_deduction: Number(b.prorata_deduction),
  missed_days_deduction: Number(b.missed_days_deduction),
  low_score_deduction: Number(b.low_score_deduction),
  score_incentives: Number(b.score_incentives),
  net_payable: Number(b.net_payable),
  total_waived_amount: Number(b.total_waived_amount || 0),
  adjusted_net_payable:
    b.adjusted_net_payable !== null && b.adjusted_net_payable !== undefined
      ? Number(b.adjusted_net_payable)
      : Number(b.net_payable),
  status: b.status,
  dispute_deadline: b.dispute_deadline,
  has_open_disputes: b.has_open_disputes,
  created_at: b.created_at,
  line_items: (b.line_items || []).map((li) => ({
    id: li.id.toString(),
    location_id: li.location_id.toString(),
    location_name: li.location_name,
    allocated_budget: Number(li.allocated_budget),
    required_days: li.required_days,
    excluded_days: li.excluded_days,
    days_cleaned: li.days_cleaned,
    frequency_pct: li.frequency_pct,
    avg_score: li.avg_score,
    score_band_pct: li.score_band_pct,
    freq_rule_type: li.freq_rule_type,
    freq_deduction_pct: li.freq_deduction_pct,
    final_payable_pct: li.final_payable_pct,
    payable_amount: Number(li.payable_amount),
    deducted_amount: Number(li.deducted_amount),
    incentive_amount: Number(li.incentive_amount),
    dispute_status: li.dispute_status || null,
    waived_amount: Number(li.waived_amount || 0),
    adjusted_payable_amount:
      li.adjusted_payable_amount !== null &&
      li.adjusted_payable_amount !== undefined
        ? Number(li.adjusted_payable_amount)
        : Number(li.payable_amount),
  })),
  disputes: (b.disputes || []).map(serializeDispute),
});

/**
 * Lists finalized / disputed / settled monthly bills for a company.
 */
export async function listFacilityBills({ companyId, facilityCompanyId = null }) {
  const where = {
    company_id: BigInt(companyId),
    ...(facilityCompanyId
      ? { facility_company_id: BigInt(facilityCompanyId) }
      : {}),
  };

  const bills = await prisma.facility_monthly_bills.findMany({
    where,
    include: {
      contract: { select: { id: true, name: true } },
      facility_company: { select: { id: true, name: true } },
      line_items: { orderBy: { location_name: "asc" } },
      disputes: {
        include: {
          facility_company: { select: { id: true, name: true } },
          line_item: { select: { id: true, location_name: true } },
          location: { select: { id: true, name: true } },
        },
        orderBy: { raised_at: "desc" },
      },
    },
    orderBy: { created_at: "desc" },
    take: 50,
  });

  return bills.map(serializeBill);
}

/**
 * Lists disputes with optional filters.
 */
export async function listFacilityDisputes({
  companyId,
  facilityCompanyId = null,
  billId = null,
  status = null,
}) {
  const where = {
    company_id: BigInt(companyId),
    ...(facilityCompanyId
      ? { facility_company_id: BigInt(facilityCompanyId) }
      : {}),
    ...(billId ? { bill_id: BigInt(billId) } : {}),
    ...(status ? { status } : {}),
  };

  const disputes = await prisma.facility_bill_disputes.findMany({
    where,
    include: {
      facility_company: { select: { id: true, name: true } },
      line_item: { select: { id: true, location_name: true } },
      location: { select: { id: true, name: true } },
      bill: {
        select: {
          id: true,
          period_start: true,
          period_end: true,
          status: true,
        },
      },
    },
    orderBy: { raised_at: "desc" },
  });

  return disputes.map(serializeDispute);
}

/**
 * Raises a new refusal / dispute on a finalized bill or a specific washroom line item.
 */
export async function createFacilityDispute({
  billId,
  companyId,
  userFacilityCompanyId = null,
  isFacilityRole = false,
  userId,
  lineItemId = null,
  reasonCategory,
  description,
  evidenceUrls = [],
  requestedExclusionDates = [],
}) {
  if (!DISPUTE_CATEGORIES.has(reasonCategory)) {
    const err = new Error("Invalid dispute reason_category");
    err.statusCode = 400;
    throw err;
  }

  if (!description || !String(description).trim()) {
    const err = new Error("Dispute description is required");
    err.statusCode = 400;
    throw err;
  }

  const bill = await prisma.facility_monthly_bills.findFirst({
    where: { id: BigInt(billId), company_id: BigInt(companyId) },
    include: { line_items: true },
  });

  if (!bill) {
    const err = new Error("Monthly bill not found");
    err.statusCode = 404;
    throw err;
  }

  if (isFacilityRole) {
    if (
      !userFacilityCompanyId ||
      !bill.facility_company_id ||
      bill.facility_company_id.toString() !== String(userFacilityCompanyId)
    ) {
      const err = new Error("You can only dispute bills for your own facility");
      err.statusCode = 403;
      throw err;
    }

    if (bill.dispute_deadline && new Date() > new Date(bill.dispute_deadline)) {
      const err = new Error("Dispute window has expired for this bill");
      err.statusCode = 400;
      throw err;
    }
  }

  let targetLineItem = null;
  let disputeScope = "BILL";
  let disputedAmount = round2(
    Number(bill.total_billed) - Number(bill.net_payable),
  );
  if (disputedAmount < 0) disputedAmount = 0;

  if (lineItemId) {
    targetLineItem = bill.line_items.find(
      (li) => li.id.toString() === String(lineItemId),
    );
    if (!targetLineItem) {
      const err = new Error("Bill line item not found");
      err.statusCode = 404;
      throw err;
    }
    disputeScope = "LINE_ITEM";
    disputedAmount = round2(Number(targetLineItem.deducted_amount || 0));

    const existingOpen = await prisma.facility_bill_disputes.findFirst({
      where: {
        bill_id: bill.id,
        line_item_id: targetLineItem.id,
        status: { in: OPEN_DISPUTE_STATUSES },
      },
    });
    if (existingOpen) {
      const err = new Error("An open dispute already exists for this washroom");
      err.statusCode = 409;
      throw err;
    }
  }

  const cleanDates = Array.isArray(requestedExclusionDates)
    ? requestedExclusionDates
        .map((d) => String(d).trim())
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    : [];

  const cleanEvidence = Array.isArray(evidenceUrls)
    ? evidenceUrls.map((u) => String(u).trim()).filter(Boolean)
    : [];

  const created = await prisma.$transaction(async (tx) => {
    const dispute = await tx.facility_bill_disputes.create({
      data: {
        company_id: bill.company_id,
        facility_company_id: bill.facility_company_id,
        bill_id: bill.id,
        line_item_id: targetLineItem ? targetLineItem.id : null,
        location_id: targetLineItem ? targetLineItem.location_id : null,
        dispute_scope: disputeScope,
        reason_category: reasonCategory,
        description: String(description).trim(),
        evidence_urls: cleanEvidence,
        requested_exclusion_dates: cleanDates,
        disputed_amount: disputedAmount,
        waived_amount: 0,
        status: "OPEN",
        raised_by: BigInt(userId),
      },
      include: {
        facility_company: { select: { id: true, name: true } },
        line_item: { select: { id: true, location_name: true } },
        location: { select: { id: true, name: true } },
        bill: {
          select: { id: true, period_start: true, period_end: true, status: true },
        },
      },
    });

    if (targetLineItem) {
      await tx.facility_bill_line_items.update({
        where: { id: targetLineItem.id },
        data: { dispute_status: "OPEN" },
      });
    }

    await tx.facility_monthly_bills.update({
      where: { id: bill.id },
      data: {
        status: "DISPUTED",
        has_open_disputes: true,
      },
    });

    return dispute;
  });

  // Notify Company Admins & Super Admins (best-effort, non-blocking)
  try {
    const [admins, raiser] = await Promise.all([
      prisma.users.findMany({
        where: {
          deleted_at: null,
          OR: [
            { company_id: bill.company_id, role_id: 2 },
            { role_id: 1 },
          ],
        },
        select: { id: true },
      }),
      prisma.users.findUnique({
        where: { id: BigInt(userId) },
        select: { name: true },
      }),
    ]);

    const adminIds = admins.map((u) => u.id);
    if (adminIds.length > 0) {
      const facilityName =
        created.facility_company?.name || "Facility Owner";
      const raiserName = raiser?.name || "Facility Admin";
      const scopeLabel =
        created.line_item?.location_name ||
        created.location?.name ||
        "Entire Bill";
      const descSnippet = String(description || "").trim().slice(0, 120);

      await dispatchNotification({
        companyId: bill.company_id,
        userIds: adminIds,
        category: "dispute_raised",
        title: `Dispute Raised - ${facilityName}`,
        body: `${raiserName} (${facilityName}) raised a ${reasonCategory.replace(/_/g, " ")} dispute on ${scopeLabel} (₹${disputedAmount}).${descSnippet ? ` Reason: "${descSnippet}"` : ""}`,
        linkUrl: "/sla-billing",
        metadata: {
          type: "FACILITY_BILL_DISPUTE_RAISED",
          dispute_id: created.id.toString(),
          bill_id: bill.id.toString(),
          facility_company_id: bill.facility_company_id.toString(),
          location_id: created.location_id ? created.location_id.toString() : null,
          reason_category: reasonCategory,
          disputed_amount: disputedAmount,
        },
      });
    }
  } catch (notifErr) {
    console.warn("⚠️ [FACILITY_SLA_DISPUTE] Failed to notify admins:", notifErr.message);
  }

  return serializeDispute(created);
}

/**
 * Resolves a dispute (Admin / Super Admin only).
 * Recalculates waived_amount, adjusted_payable_amount, and bill adjusted_net_payable.
 */
export async function resolveFacilityDispute({
  disputeId,
  companyId,
  reviewerId,
  resolution,
  waivedAmount = null,
  reviewerNotes = "",
}) {
  if (!DISPUTE_RESOLUTIONS.has(resolution)) {
    const err = new Error(
      "resolution must be APPROVED_FULL, APPROVED_PARTIAL, or REJECTED",
    );
    err.statusCode = 400;
    throw err;
  }

  const dispute = await prisma.facility_bill_disputes.findFirst({
    where: { id: BigInt(disputeId), company_id: BigInt(companyId) },
    include: { bill: true, line_item: true },
  });

  if (!dispute) {
    const err = new Error("Dispute not found");
    err.statusCode = 404;
    throw err;
  }

  if (!OPEN_DISPUTE_STATUSES.includes(dispute.status)) {
    const err = new Error("Dispute has already been resolved or withdrawn");
    err.statusCode = 400;
    throw err;
  }

  let finalWaived = 0;
  const maxDisputable = Number(dispute.disputed_amount || 0);

  if (resolution === "APPROVED_FULL") {
    finalWaived = maxDisputable;
  } else if (resolution === "APPROVED_PARTIAL") {
    const parsed = Number(waivedAmount);
    if (Number.isNaN(parsed) || parsed < 0 || parsed > maxDisputable) {
      const err = new Error(
        `waived_amount must be between 0 and ${maxDisputable}`,
      );
      err.statusCode = 400;
      throw err;
    }
    finalWaived = round2(parsed);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const saved = await tx.facility_bill_disputes.update({
      where: { id: dispute.id },
      data: {
        status: resolution,
        waived_amount: finalWaived,
        reviewed_by: BigInt(reviewerId),
        reviewed_at: new Date(),
        reviewer_notes: reviewerNotes ? String(reviewerNotes).trim() : null,
      },
      include: {
        facility_company: { select: { id: true, name: true } },
        line_item: { select: { id: true, location_name: true } },
        location: { select: { id: true, name: true } },
        bill: {
          select: { id: true, period_start: true, period_end: true, status: true },
        },
      },
    });

    // If UNLOGGED_EXCLUSION is approved and dates were requested, log them in washroom_exclusion_days
    if (
      (resolution === "APPROVED_FULL" || resolution === "APPROVED_PARTIAL") &&
      dispute.reason_category === "UNLOGGED_EXCLUSION" &&
      dispute.location_id &&
      Array.isArray(dispute.requested_exclusion_dates)
    ) {
      for (const dateStr of dispute.requested_exclusion_dates) {
        const dt = new Date(`${dateStr}T00:00:00.000Z`);
        if (Number.isNaN(dt.getTime())) continue;
        await tx.washroom_exclusion_days.upsert({
          where: {
            location_id_exclusion_date: {
              location_id: dispute.location_id,
              exclusion_date: dt,
            },
          },
          update: {
            reason: "CLOSED",
            note: `Auto-approved via dispute #${dispute.id.toString()}`,
            approved_by: BigInt(reviewerId),
          },
          create: {
            company_id: dispute.company_id,
            location_id: dispute.location_id,
            exclusion_date: dt,
            reason: "CLOSED",
            note: `Auto-approved via dispute #${dispute.id.toString()}`,
            approved_by: BigInt(reviewerId),
          },
        });
      }
    }

    if (dispute.line_item_id && dispute.line_item) {
      const lineWaived = round2(
        Number(dispute.line_item.waived_amount || 0) + finalWaived,
      );
      const adjustedPayable = round2(
        Number(dispute.line_item.payable_amount || 0) + lineWaived,
      );
      await tx.facility_bill_line_items.update({
        where: { id: dispute.line_item_id },
        data: {
          dispute_status: resolution,
          waived_amount: lineWaived,
          adjusted_payable_amount: adjustedPayable,
        },
      });
    }

    const allBillDisputes = await tx.facility_bill_disputes.findMany({
      where: { bill_id: dispute.bill_id },
      select: { status: true, waived_amount: true },
    });

    const stillOpen = allBillDisputes.some((d) =>
      OPEN_DISPUTE_STATUSES.includes(d.status),
    );
    const totalWaived = round2(
      allBillDisputes.reduce((sum, d) => sum + Number(d.waived_amount || 0), 0),
    );
    const adjustedNet = round2(
      Number(dispute.bill.net_payable || 0) + totalWaived,
    );

    await tx.facility_monthly_bills.update({
      where: { id: dispute.bill_id },
      data: {
        has_open_disputes: stillOpen,
        status: stillOpen ? "DISPUTED" : "SETTLED",
        total_waived_amount: totalWaived,
        adjusted_net_payable: adjustedNet,
      },
    });

    return saved;
  });

  return serializeDispute(updated);
}

/**
 * Allows the contractor (or admin) to withdraw an OPEN dispute.
 */
export async function withdrawFacilityDispute({
  disputeId,
  companyId,
  userFacilityCompanyId = null,
  isFacilityRole = false,
}) {
  const dispute = await prisma.facility_bill_disputes.findFirst({
    where: { id: BigInt(disputeId), company_id: BigInt(companyId) },
  });

  if (!dispute) {
    const err = new Error("Dispute not found");
    err.statusCode = 404;
    throw err;
  }

  if (
    isFacilityRole &&
    (!userFacilityCompanyId ||
      !dispute.facility_company_id ||
      dispute.facility_company_id.toString() !== String(userFacilityCompanyId))
  ) {
    const err = new Error("You can only withdraw your own facility disputes");
    err.statusCode = 403;
    throw err;
  }

  if (!OPEN_DISPUTE_STATUSES.includes(dispute.status)) {
    const err = new Error("Only open disputes can be withdrawn");
    err.statusCode = 400;
    throw err;
  }

  const updated = await prisma.$transaction(async (tx) => {
    const saved = await tx.facility_bill_disputes.update({
      where: { id: dispute.id },
      data: { status: "WITHDRAWN" },
      include: {
        facility_company: { select: { id: true, name: true } },
        line_item: { select: { id: true, location_name: true } },
        location: { select: { id: true, name: true } },
        bill: {
          select: { id: true, period_start: true, period_end: true, status: true },
        },
      },
    });

    if (dispute.line_item_id) {
      await tx.facility_bill_line_items.update({
        where: { id: dispute.line_item_id },
        data: { dispute_status: "WITHDRAWN" },
      });
    }

    const remainingOpen = await tx.facility_bill_disputes.count({
      where: { bill_id: dispute.bill_id, status: { in: OPEN_DISPUTE_STATUSES } },
    });

    await tx.facility_monthly_bills.update({
      where: { id: dispute.bill_id },
      data: {
        has_open_disputes: remainingOpen > 0,
        status: remainingOpen > 0 ? "DISPUTED" : "FINALIZED",
      },
    });

    return saved;
  });

  return serializeDispute(updated);
}
