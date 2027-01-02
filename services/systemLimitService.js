import prisma from "../config/prismaClient.mjs";

export const CANONICAL_LIMIT_KEYS = [
  "MAX_WASHROOMS",
  "MAX_USERS",
  "MAX_ADMINS",
  "MAX_CLEANERS",
  "MAX_SUPERVISORS",
  "MAX_WASHROOMS_PER_CLEANER",
  "MAX_CLEANERS_PER_WASHROOM",
];

export const CODE_DEFAULT_LIMITS = {
  MAX_WASHROOMS: { limit_value: 100, is_enabled: true },
  MAX_USERS: { limit_value: 500, is_enabled: true },
  MAX_ADMINS: { limit_value: 5, is_enabled: true },
  MAX_CLEANERS: { limit_value: 50, is_enabled: true },
  MAX_SUPERVISORS: { limit_value: 10, is_enabled: true },
  MAX_WASHROOMS_PER_CLEANER: { limit_value: 10, is_enabled: true },
  MAX_CLEANERS_PER_WASHROOM: { limit_value: 5, is_enabled: true },
};

export const ROLE_IDS = {
  SUPER_ADMIN: 1,
  COMPANY_ADMIN: 2,
  SUPERVISOR: 3,
  CLEANER: 5,
};

const ENTITY_STEP_MAP = {
  MAX_WASHROOMS: "washrooms",
  MAX_USERS: "users",
  MAX_ADMINS: "users",
  MAX_CLEANERS: "users",
  MAX_SUPERVISORS: "users",
  MAX_WASHROOMS_PER_CLEANER: "users",
  MAX_CLEANERS_PER_WASHROOM: "users",
};

const FRIENDLY_LIMIT_LABELS = {
  MAX_WASHROOMS: { singular: "washroom", plural: "washrooms" },
  MAX_USERS: { singular: "user", plural: "users" },
  MAX_ADMINS: { singular: "admin", plural: "admins" },
  MAX_CLEANERS: { singular: "cleaner", plural: "cleaners" },
  MAX_SUPERVISORS: { singular: "supervisor", plural: "supervisors" },
  MAX_WASHROOMS_PER_CLEANER: { singular: "washroom assignment", plural: "washroom assignments" },
  MAX_CLEANERS_PER_WASHROOM: { singular: "cleaner assignment", plural: "cleaner assignments" },
};

const formatUserFriendlyLimitMessage = (limitKey, limitValue, currentValue) => {
  const labels = FRIENDLY_LIMIT_LABELS[limitKey] || {
    singular: "item",
    plural: "items",
  };

  if (limitKey === "MAX_WASHROOMS_PER_CLEANER") {
    return limitValue === 0
      ? "Assigning washrooms to cleaners is currently disabled on your plan. Please contact your Super Admin."
      : `This cleaner has reached the maximum of ${limitValue} washroom assignment${limitValue === 1 ? "" : "s"} allowed on your plan.`;
  }

  if (limitKey === "MAX_CLEANERS_PER_WASHROOM") {
    return limitValue === 0
      ? "Assigning cleaners to washrooms is currently disabled on your plan. Please contact your Super Admin."
      : `This washroom has reached the maximum of ${limitValue} cleaner${limitValue === 1 ? "" : "s"} allowed on your plan.`;
  }

  if (limitValue === 0) {
    return `Adding ${labels.plural} is currently disabled on your plan. Please contact your Super Admin.`;
  }

  const capLabel = labels.singular.charAt(0).toUpperCase() + labels.singular.slice(1);
  return `${capLabel} limit reached (${currentValue} of ${limitValue} used). Please contact your Super Admin to increase your plan limit.`;
};

/**
 * Create a standardized 403 LIMIT_REACHED Error carrying the API payload.
 */
export const createLimitError = ({
  limitKey,
  limitValue,
  currentValue,
  attemptedValue,
  step = null,
  message = null,
}) => {
  const resolvedStep = step ?? ENTITY_STEP_MAP[limitKey] ?? null;
  const resolvedMessage =
    message || formatUserFriendlyLimitMessage(limitKey, limitValue, currentValue);

  const err = new Error(resolvedMessage);
  err.statusCode = 403;
  err.code = "LIMIT_REACHED";
  err.payload = {
    success: false,
    code: "LIMIT_REACHED",
    error: "LIMIT_REACHED",
    step: resolvedStep,
    limit_key: limitKey,
    limit_value: limitValue,
    current_value: currentValue,
    attempted_value: attemptedValue,
    message: resolvedMessage,
  };
  return err;
};

/**
 * Resolve effective limit for a company (company row -> global template -> code default).
 * Never mutates global rows.
 */
export const getEffectiveLimit = async (tx = prisma, companyId, limitKey) => {
  const db = tx || prisma;
  let companyRow = null;

  if (companyId !== null && companyId !== undefined && companyId !== "") {
    companyRow = await db.system_limits.findFirst({
      where: {
        company_id: BigInt(companyId),
        limit_key: limitKey,
      },
    });
  }

  if (companyRow) {
    return {
      limit_key: limitKey,
      limit_value: companyRow.limit_value,
      is_enabled: companyRow.is_enabled,
      is_company_override: true,
      rowId: companyRow.id,
    };
  }

  const globalRow = await db.system_limits.findFirst({
    where: {
      company_id: null,
      limit_key: limitKey,
    },
  });

  if (globalRow) {
    return {
      limit_key: limitKey,
      limit_value: globalRow.limit_value,
      is_enabled: globalRow.is_enabled,
      is_company_override: false,
      rowId: null,
    };
  }

  const fallback = CODE_DEFAULT_LIMITS[limitKey] || {
    limit_value: 0,
    is_enabled: true,
  };

  return {
    limit_key: limitKey,
    limit_value: fallback.limit_value,
    is_enabled: fallback.is_enabled,
    is_company_override: false,
    rowId: null,
  };
};

export const validateLimitConsistency = (limitsByKey = {}) => {
  const maxUsers = limitsByKey.MAX_USERS;
  if (!maxUsers?.is_enabled) {
    return { valid: true };
  }

  const maxAdmins = limitsByKey.MAX_ADMINS;
  const maxCleaners = limitsByKey.MAX_CLEANERS;
  const maxSupervisors = limitsByKey.MAX_SUPERVISORS;

  const adminsCap = maxAdmins?.is_enabled
    ? Number(maxAdmins.limit_value ?? 0)
    : 0;
  const cleanersCap = maxCleaners?.is_enabled
    ? Number(maxCleaners.limit_value ?? 0)
    : 0;
  const supervisorsCap = maxSupervisors?.is_enabled
    ? Number(maxSupervisors.limit_value ?? 0)
    : 0;
  const usersCap = Number(maxUsers.limit_value ?? 0);

  if (adminsCap + cleanersCap + supervisorsCap > usersCap) {
    return {
      valid: false,
      error: {
        success: false,
        code: "INVALID_LIMIT_HIERARCHY",
        message: `Admins (${adminsCap}) + Cleaners (${cleanersCap}) + Supervisors (${supervisorsCap}) cannot exceed Max Users (${usersCap}).`,
      },
    };
  }

  return { valid: true };
};

/**
 * Compute live entity counts for a single limitKey using explicit deleted_at: null filters.
 */
export const getLiveEntityCount = async (tx = prisma, companyId, limitKey) => {
  const db = tx || prisma;
  const companyBigInt = BigInt(companyId);

  switch (limitKey) {
    case "MAX_WASHROOMS":
      // Disabled washrooms (status: false) still count toward MAX_WASHROOMS
      return db.locations.count({
        where: { company_id: companyBigInt, deleted_at: null },
      });
    case "MAX_USERS":
      return db.users.count({
        where: {
          company_id: companyBigInt,
          deleted_at: null,
          role_id: { not: ROLE_IDS.SUPER_ADMIN },
        },
      });
    case "MAX_ADMINS":
      return db.users.count({
        where: {
          company_id: companyBigInt,
          deleted_at: null,
          role_id: ROLE_IDS.COMPANY_ADMIN,
        },
      });
    case "MAX_CLEANERS":
      return db.users.count({
        where: {
          company_id: companyBigInt,
          deleted_at: null,
          role_id: ROLE_IDS.CLEANER,
        },
      });
    case "MAX_SUPERVISORS":
      return db.users.count({
        where: {
          company_id: companyBigInt,
          deleted_at: null,
          role_id: ROLE_IDS.SUPERVISOR,
        },
      });
    case "MAX_WASHROOMS_PER_CLEANER":
    case "MAX_CLEANERS_PER_WASHROOM":
    default:
      return 0;
  }
};

/**
 * Compute live counts for all 6 canonical keys in parallel.
 */
export const getLiveUsageMap = async (tx = prisma, companyId) => {
  const db = tx || prisma;
  const companyBigInt = BigInt(companyId);

  const [
    washroomsCount,
    usersCount,
    adminsCount,
    cleanersCount,
    supervisorsCount,
  ] = await Promise.all([
    db.locations.count({
      where: { company_id: companyBigInt, deleted_at: null },
    }),
    db.users.count({
      where: {
        company_id: companyBigInt,
        deleted_at: null,
        role_id: { not: ROLE_IDS.SUPER_ADMIN },
      },
    }),
    db.users.count({
      where: {
        company_id: companyBigInt,
        deleted_at: null,
        role_id: ROLE_IDS.COMPANY_ADMIN,
      },
    }),
    db.users.count({
      where: {
        company_id: companyBigInt,
        deleted_at: null,
        role_id: ROLE_IDS.CLEANER,
      },
    }),
    db.users.count({
      where: {
        company_id: companyBigInt,
        deleted_at: null,
        role_id: ROLE_IDS.SUPERVISOR,
      },
    }),
  ]);

  return {
    MAX_WASHROOMS: washroomsCount,
    MAX_USERS: usersCount,
    MAX_ADMINS: adminsCount,
    MAX_CLEANERS: cleanersCount,
    MAX_SUPERVISORS: supervisorsCount,
    MAX_WASHROOMS_PER_CLEANER: 0,
    MAX_CLEANERS_PER_WASHROOM: 0,
  };
};

/**
 * Acquire a transaction-scoped PostgreSQL advisory lock for (companyId, lockKey).
 */
export const acquireLimitLock = async (tx, companyId, lockKey) => {
  const namespace = `limit:${String(companyId)}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${String(lockKey)}))`;
};

/**
 * Atomically lock, check live count, and validate (currentValue + delta <= limit_value).
 */
export const enforceEntityLimit = async (
  tx,
  companyId,
  limitKey,
  delta = 1,
  step = null,
) => {
  await acquireLimitLock(tx, companyId, limitKey);

  const effective = await getEffectiveLimit(tx, companyId, limitKey);
  if (!effective.is_enabled) {
    return { allowed: true, unlimited: true, effective };
  }

  const currentValue = await getLiveEntityCount(tx, companyId, limitKey);
  const attemptedValue = currentValue + delta;

  if (attemptedValue > effective.limit_value) {
    throw createLimitError({
      limitKey,
      limitValue: effective.limit_value,
      currentValue,
      attemptedValue,
      step,
    });
  }

  return {
    allowed: true,
    unlimited: false,
    effective,
    currentValue,
    nextValue: attemptedValue,
  };
};

/**
 * Best-effort sync of cached current_value ONLY on existing company-scoped rows.
 * Never creates or mutates global (company_id IS NULL) rows.
 */
export const syncCompanyLimitCache = async (
  tx,
  companyId,
  limitKeys = CANONICAL_LIMIT_KEYS,
) => {
  if (companyId === null || companyId === undefined || companyId === "") {
    return;
  }

  const companyBigInt = BigInt(companyId);
  const keysToSync = Array.isArray(limitKeys) ? limitKeys : [limitKeys];
  const usageMap = await getLiveUsageMap(tx, companyBigInt);

  for (const key of keysToSync) {
    if (!CANONICAL_LIMIT_KEYS.includes(key)) continue;
    await tx.system_limits.updateMany({
      where: {
        company_id: companyBigInt,
        limit_key: key,
      },
      data: {
        current_value: usageMap[key] ?? 0,
        updated_at: new Date(),
      },
    });
  }
};

/**
 * Atomically validate MAX_WASHROOMS_PER_CLEANER and MAX_CLEANERS_PER_WASHROOM
 * for a batch of { cleanerUserId, locationId } pairs.
 */
export const enforceAssignmentLimits = async (
  tx,
  companyId,
  assignmentsToAdd = [],
) => {
  if (!Array.isArray(assignmentsToAdd) || assignmentsToAdd.length === 0) {
    return { allowed: true };
  }

  const companyBigInt = BigInt(companyId);

  // Deduplicate incoming pairs & collect deterministic sorted lock keys to prevent deadlocks
  const pairSet = new Set();
  const normalizedPairs = [];
  const cleanerIds = new Set();
  const locationIds = new Set();

  for (const item of assignmentsToAdd) {
    if (!item?.cleanerUserId || !item?.locationId) continue;
    const cId = String(item.cleanerUserId);
    const lId = String(item.locationId);
    const pairKey = `${cId}:${lId}`;
    if (!pairSet.has(pairKey)) {
      pairSet.add(pairKey);
      normalizedPairs.push({ cleanerUserId: cId, locationId: lId });
      cleanerIds.add(cId);
      locationIds.add(lId);
    }
  }

  if (normalizedPairs.length === 0) {
    return { allowed: true };
  }

  const lockKeys = [
    ...Array.from(cleanerIds).map((id) => `cleaner:${id}`),
    ...Array.from(locationIds).map((id) => `location:${id}`),
  ].sort();

  for (const lockKey of lockKeys) {
    await acquireLimitLock(tx, companyId, lockKey);
  }

  const [maxPerCleaner, maxPerWashroom] = await Promise.all([
    getEffectiveLimit(tx, companyId, "MAX_WASHROOMS_PER_CLEANER"),
    getEffectiveLimit(tx, companyId, "MAX_CLEANERS_PER_WASHROOM"),
  ]);

  if (!maxPerCleaner.is_enabled && !maxPerWashroom.is_enabled) {
    return { allowed: true, unlimited: true };
  }

  // Fetch existing active assignments for the involved cleaners or locations
  const activeAssignments = await tx.cleaner_assignments.findMany({
    where: {
      company_id: companyBigInt,
      status: "assigned",
      deleted_at: null,
      OR: [
        { cleaner_user_id: { in: Array.from(cleanerIds).map((id) => BigInt(id)) } },
        { location_id: { in: Array.from(locationIds).map((id) => BigInt(id)) } },
      ],
    },
    select: {
      cleaner_user_id: true,
      location_id: true,
    },
  });

  const existingPairSet = new Set();
  const cleanerCountMap = new Map();
  const locationCountMap = new Map();

  for (const row of activeAssignments) {
    if (!row.cleaner_user_id || !row.location_id) continue;
    const cId = row.cleaner_user_id.toString();
    const lId = row.location_id.toString();
    existingPairSet.add(`${cId}:${lId}`);
    cleanerCountMap.set(cId, (cleanerCountMap.get(cId) || 0) + 1);
    locationCountMap.set(lId, (locationCountMap.get(lId) || 0) + 1);
  }

  // Only count new pairs not already actively assigned
  const newPairs = normalizedPairs.filter(
    (p) => !existingPairSet.has(`${p.cleanerUserId}:${p.locationId}`),
  );

  const addedPerCleaner = new Map();
  const addedPerLocation = new Map();
  for (const p of newPairs) {
    addedPerCleaner.set(
      p.cleanerUserId,
      (addedPerCleaner.get(p.cleanerUserId) || 0) + 1,
    );
    addedPerLocation.set(
      p.locationId,
      (addedPerLocation.get(p.locationId) || 0) + 1,
    );
  }

  if (maxPerCleaner.is_enabled) {
    for (const [cId, addCount] of addedPerCleaner.entries()) {
      const currentValue = cleanerCountMap.get(cId) || 0;
      const attemptedValue = currentValue + addCount;
      if (attemptedValue > maxPerCleaner.limit_value) {
        throw createLimitError({
          limitKey: "MAX_WASHROOMS_PER_CLEANER",
          limitValue: maxPerCleaner.limit_value,
          currentValue,
          attemptedValue,
          step: "users",
          message: `Cleaner (ID: ${cId}) assignment limit exceeded: attempted ${attemptedValue}, maximum allowed is ${maxPerCleaner.limit_value} washrooms per cleaner.`,
        });
      }
    }
  }

  if (maxPerWashroom.is_enabled) {
    for (const [lId, addCount] of addedPerLocation.entries()) {
      const currentValue = locationCountMap.get(lId) || 0;
      const attemptedValue = currentValue + addCount;
      if (attemptedValue > maxPerWashroom.limit_value) {
        throw createLimitError({
          limitKey: "MAX_CLEANERS_PER_WASHROOM",
          limitValue: maxPerWashroom.limit_value,
          currentValue,
          attemptedValue,
          step: "users",
          message: `Washroom (ID: ${lId}) assignment limit exceeded: attempted ${attemptedValue}, maximum allowed is ${maxPerWashroom.limit_value} cleaners per washroom.`,
        });
      }
    }
  }

  return { allowed: true };
};
