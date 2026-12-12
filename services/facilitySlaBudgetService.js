import prisma from "../config/prismaClient.mjs";

export const DEFAULT_SCORE_BANDS = [
  { minScore: 8.0, payoutPct: 105, tier: "Excellent (Gain)" },
  { minScore: 7.0, payoutPct: 100, tier: "Good (Pass)" },
  { minScore: 6.0, payoutPct: 90, tier: "Average" },
  { minScore: 0, payoutPct: 80, tier: "Poor" },
];

export const DEFAULT_FREQUENCY_BANDS = {
  fullMinPct: 95,
  minorMinPct: 80,
  minorDeductionPct: 5,
  moderateMinPct: 50,
  moderateDeductionPct: 10,
  proRataCutoffPct: 50,
};

export const ALLOCATION_MODES = [
  "PER_WASHROOM",
  "PER_SEAT_FIXTURE",
  "PER_SQFT",
  "PER_BLOCK",
  "LUMP_SUM",
];

const round2 = (num) => Math.round((Number(num) + Number.EPSILON) * 100) / 100;

/**
 * Computes allocation weight W_i for a single washroom entry based on granularity mode.
 */
export function computeAllocationWeight(item, mode = "PER_WASHROOM") {
  if (mode === "PER_SEAT_FIXTURE") {
    const seats = Number(item.seat_count ?? 1);
    const urinals = Number(item.urinal_count ?? 0);
    const basins = Number(item.basin_count ?? 0);
    const weighted = 1.0 * seats + 0.5 * urinals + 0.5 * basins;
    return weighted > 0 ? weighted : 1;
  }

  if (mode === "PER_SQFT" || mode === "PER_SQM") {
    const area = Number(item.area_sqft ?? 0);
    return area > 0 ? area : 1;
  }

  return 1;
}

/**
 * Runs the Budget Allocation & Calibration Engine across a set of washrooms:
 * - Shadow mode: ₹100 per active washroom
 * - Scenario A: Sum of manual_budget values defines total
 * - Scenario B1: Fixed cap + partial manual_budget -> remainder split by weight
 * - Scenario B2: Fixed cap + all manual_budget -> proportional calibration
 * - Default: Equal or weighted split of totalMonthlyBudget
 */
export function calculateCalibratedAllocations({
  allocations = [],
  totalMonthlyBudget = 0,
  allocationMode = "PER_WASHROOM",
  isShadowMode = false,
}) {
  const activeItems = allocations.filter((a) => a.is_active !== false);
  if (activeItems.length === 0) return [];

  if (isShadowMode) {
    return allocations.map((item) => ({
      ...item,
      weight: computeAllocationWeight(item, allocationMode),
      calibrated_budget: item.is_active === false ? 0 : 100,
    }));
  }

  const cap = Number(totalMonthlyBudget || 0);
  const withWeights = activeItems.map((item) => ({
    ...item,
    weight: computeAllocationWeight(item, allocationMode),
    manualNum:
      item.manual_budget !== null &&
      item.manual_budget !== undefined &&
      item.manual_budget !== ""
        ? Number(item.manual_budget)
        : null,
  }));

  const manualItems = withWeights.filter(
    (i) => i.manualNum !== null && !Number.isNaN(i.manualNum) && i.manualNum >= 0,
  );
  const unassignedItems = withWeights.filter(
    (i) => i.manualNum === null || Number.isNaN(i.manualNum) || i.manualNum < 0,
  );

  const calibratedByLoc = new Map();

  if (manualItems.length > 0 && cap <= 0) {
    // Scenario A: Sum of individual budgets defines total
    for (const item of withWeights) {
      calibratedByLoc.set(
        String(item.location_id),
        round2(item.manualNum ?? 0),
      );
    }
  } else if (manualItems.length === withWeights.length && cap > 0) {
    // Scenario B2: Proportional calibration to match fixed cap
    const rawSum = manualItems.reduce((acc, i) => acc + i.manualNum, 0);
    if (rawSum > 0) {
      const ratio = cap / rawSum;
      for (const item of manualItems) {
        calibratedByLoc.set(
          String(item.location_id),
          round2(item.manualNum * ratio),
        );
      }
    } else {
      const totalWeight = withWeights.reduce((acc, i) => acc + i.weight, 0);
      for (const item of withWeights) {
        calibratedByLoc.set(
          String(item.location_id),
          round2(totalWeight > 0 ? (cap * item.weight) / totalWeight : 0),
        );
      }
    }
  } else if (manualItems.length > 0 && unassignedItems.length > 0 && cap > 0) {
    // Scenario B1: Partial allocation + remaining budget split by weight
    const fixedSum = manualItems.reduce((acc, i) => acc + i.manualNum, 0);
    const remaining = Math.max(0, cap - fixedSum);
    const unassignedWeightSum = unassignedItems.reduce(
      (acc, i) => acc + i.weight,
      0,
    );

    for (const item of manualItems) {
      calibratedByLoc.set(String(item.location_id), round2(item.manualNum));
    }
    for (const item of unassignedItems) {
      const share =
        unassignedWeightSum > 0
          ? (remaining * item.weight) / unassignedWeightSum
          : 0;
      calibratedByLoc.set(String(item.location_id), round2(share));
    }
  } else {
    // Pure Equal / Weighted split of totalMonthlyBudget
    const totalWeight = withWeights.reduce((acc, i) => acc + i.weight, 0);
    for (const item of withWeights) {
      const share = totalWeight > 0 ? (cap * item.weight) / totalWeight : 0;
      calibratedByLoc.set(String(item.location_id), round2(share));
    }
  }

  return allocations.map((item) => ({
    ...item,
    weight: computeAllocationWeight(item, allocationMode),
    calibrated_budget:
      item.is_active === false
        ? 0
        : (calibratedByLoc.get(String(item.location_id)) ?? 0),
  }));
}

/**
 * Calibrates and persists washroom_budget_allocations for an existing contract.
 */
export async function calibrateContractBudgets({
  contractId,
  allocationMode,
  totalMonthlyBudget,
  isShadowMode,
  overrides = [],
}) {
  const contract = await prisma.facility_sla_contracts.findUnique({
    where: { id: BigInt(contractId) },
    include: { budget_allocations: true },
  });

  if (!contract || contract.deleted_at) {
    throw new Error("Facility SLA contract not found");
  }

  const effectiveMode = allocationMode || contract.allocation_mode;
  const effectiveBudget =
    totalMonthlyBudget !== undefined
      ? Number(totalMonthlyBudget)
      : Number(contract.total_monthly_budget);
  const effectiveShadow =
    isShadowMode !== undefined ? Boolean(isShadowMode) : contract.is_shadow_mode;

  // Ensure every active location under the company/facility has an allocation row
  const locWhere = {
    company_id: contract.company_id,
    deleted_at: null,
    ...(contract.facility_company_id
      ? { facility_company_id: contract.facility_company_id }
      : {}),
  };

  const locations = await prisma.locations.findMany({
    where: locWhere,
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  const existingByLoc = new Map(
    contract.budget_allocations.map((a) => [a.location_id.toString(), a]),
  );
  const overrideByLoc = new Map(
    overrides.map((o) => [String(o.location_id), o]),
  );

  const mergedItems = locations.map((loc) => {
    const locKey = loc.id.toString();
    const existing = existingByLoc.get(locKey);
    const ov = overrideByLoc.get(locKey);

    return {
      location_id: loc.id,
      manual_budget:
        ov?.manual_budget !== undefined
          ? ov.manual_budget
          : (existing?.manual_budget ?? null),
      seat_count:
        ov?.seat_count !== undefined
          ? Number(ov.seat_count)
          : (existing?.seat_count ?? 1),
      urinal_count:
        ov?.urinal_count !== undefined
          ? Number(ov.urinal_count)
          : (existing?.urinal_count ?? 0),
      basin_count:
        ov?.basin_count !== undefined
          ? Number(ov.basin_count)
          : (existing?.basin_count ?? 0),
      area_sqft:
        ov?.area_sqft !== undefined
          ? ov.area_sqft !== null
            ? Number(ov.area_sqft)
            : null
          : (existing?.area_sqft ?? null),
      block_name:
        ov?.block_name !== undefined
          ? ov.block_name
          : (existing?.block_name ?? null),
      is_active:
        ov?.is_active !== undefined
          ? Boolean(ov.is_active)
          : (existing?.is_active ?? true),
    };
  });

  const calibrated = calculateCalibratedAllocations({
    allocations: mergedItems,
    totalMonthlyBudget: effectiveBudget,
    allocationMode: effectiveMode,
    isShadowMode: effectiveShadow,
  });

  await prisma.$transaction(
    async (tx) => {
      await tx.facility_sla_contracts.update({
        where: { id: contract.id },
        data: {
          allocation_mode: effectiveMode,
          total_monthly_budget: effectiveBudget,
          is_shadow_mode: effectiveShadow,
        },
      });

      await Promise.all(
        calibrated.map((item) =>
          tx.washroom_budget_allocations.upsert({
            where: {
              contract_id_location_id: {
                contract_id: contract.id,
                location_id: item.location_id,
              },
            },
            update: {
              manual_budget:
                item.manual_budget !== null && item.manual_budget !== ""
                  ? Number(item.manual_budget)
                  : null,
              calibrated_budget: item.calibrated_budget,
              seat_count: item.seat_count,
              urinal_count: item.urinal_count,
              basin_count: item.basin_count,
              area_sqft: item.area_sqft,
              block_name: item.block_name,
              is_active: item.is_active,
            },
            create: {
              contract_id: contract.id,
              location_id: item.location_id,
              manual_budget:
                item.manual_budget !== null && item.manual_budget !== ""
                  ? Number(item.manual_budget)
                  : null,
              calibrated_budget: item.calibrated_budget,
              seat_count: item.seat_count,
              urinal_count: item.urinal_count,
              basin_count: item.basin_count,
              area_sqft: item.area_sqft,
              block_name: item.block_name,
              is_active: item.is_active,
            },
          }),
        ),
      );
    },
    { maxWait: 10000, timeout: 30000 },
  );

  return prisma.facility_sla_contracts.findUnique({
    where: { id: contract.id },
    include: {
      budget_allocations: {
        include: { location: { select: { id: true, name: true, city: true } } },
      },
    },
  });
}
