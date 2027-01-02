import prisma from "../config/prismaClient.mjs";
import { serializeBigInt } from "../utils/serializer.js";
import {
  CANONICAL_LIMIT_KEYS,
  CODE_DEFAULT_LIMITS,
  getEffectiveLimit,
  getLiveUsageMap,
  validateLimitConsistency,
} from "../services/systemLimitService.js";

const isValidNonNegInt = (val) => {
  const num = Number(val);
  return Number.isInteger(num) && num >= 0;
};

const buildGlobalDefaultsList = async (tx = prisma) => {
  const globalRows = await tx.system_limits.findMany({
    where: { company_id: null },
  });
  const rowMap = new Map(globalRows.map((r) => [r.limit_key, r]));

  return CANONICAL_LIMIT_KEYS.map((key) => {
    const dbRow = rowMap.get(key);
    const fallback = CODE_DEFAULT_LIMITS[key];
    return {
      id: dbRow?.id ?? null,
      company_id: null,
      limit_key: key,
      limit_value: dbRow ? dbRow.limit_value : fallback.limit_value,
      current_value: 0,
      is_enabled: dbRow ? dbRow.is_enabled : fallback.is_enabled,
      is_inherited: !dbRow,
      updated_by: dbRow?.updated_by ?? null,
      created_at: dbRow?.created_at ?? null,
      updated_at: dbRow?.updated_at ?? null,
    };
  });
};

// 1. View Limits (Company-scoped or Global templates for Super Admin)
export const getLimits = async (req, res) => {
  try {
    const isSuperAdmin = Number(req.user?.role_id) === 1;
    const requestedCompanyId = req.query?.company_id;

    let targetCompanyId = null;
    if (!isSuperAdmin) {
      if (!req.user?.company_id) {
        return res.status(400).json({
          success: false,
          message: "Company ID is missing from user context.",
        });
      }
      targetCompanyId = String(req.user.company_id);
    } else if (
      requestedCompanyId &&
      requestedCompanyId !== "global" &&
      requestedCompanyId !== "null"
    ) {
      targetCompanyId = String(requestedCompanyId);
    }

    if (!targetCompanyId) {
      const globalData = await buildGlobalDefaultsList(prisma);
      return res.status(200).json({
        success: true,
        scope: "global",
        company_id: null,
        data: serializeBigInt(globalData),
      });
    }

    const companyBigInt = BigInt(targetCompanyId);
    const [companyRows, globalRows, liveUsage] = await Promise.all([
      prisma.system_limits.findMany({
        where: { company_id: companyBigInt },
      }),
      prisma.system_limits.findMany({
        where: { company_id: null },
      }),
      getLiveUsageMap(prisma, companyBigInt),
    ]);

    const companyMap = new Map(companyRows.map((r) => [r.limit_key, r]));
    const globalMap = new Map(globalRows.map((r) => [r.limit_key, r]));

    const hydrated = CANONICAL_LIMIT_KEYS.map((key) => {
      const cRow = companyMap.get(key);
      const gRow = globalMap.get(key);
      const fallback = CODE_DEFAULT_LIMITS[key];
      const base = cRow || gRow || fallback;

      return {
        id: cRow?.id ?? null,
        company_id: companyBigInt,
        limit_key: key,
        limit_value: base.limit_value,
        current_value: liveUsage[key] ?? 0,
        is_enabled: base.is_enabled,
        is_inherited: !cRow,
        updated_by: cRow?.updated_by ?? null,
        created_at: cRow?.created_at ?? null,
        updated_at: cRow?.updated_at ?? null,
      };
    });

    return res.status(200).json({
      success: true,
      scope: "company",
      company_id: targetCompanyId,
      data: serializeBigInt(hydrated),
    });
  } catch (error) {
    console.error("Error fetching limits:", error);
    return res
      .status(500)
      .json({ success: false, error: "Failed to fetch limits" });
  }
};

// 2. View Global Read-Only Defaults
export const getDefaultLimits = async (req, res) => {
  try {
    const defaults = await buildGlobalDefaultsList(prisma);
    return res.status(200).json({
      success: true,
      data: serializeBigInt(defaults),
    });
  } catch (error) {
    console.error("Error fetching default limits:", error);
    return res
      .status(500)
      .json({ success: false, error: "Failed to fetch default limits" });
  }
};

// 3. Set or Update a Single Limit (Super Admin Only)
export const setLimit = async (req, res) => {
  try {
    const { company_id, limit_key, limit_value, is_enabled } = req.body || {};

    if (!CANONICAL_LIMIT_KEYS.includes(limit_key)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_LIMIT_KEY",
        message: `Invalid limit_key. Must be one of: ${CANONICAL_LIMIT_KEYS.join(", ")}`,
      });
    }

    if (!isValidNonNegInt(limit_value)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_LIMIT_VALUE",
        message: "limit_value must be a non-negative integer.",
      });
    }

    const parsedLimitValue = Number(limit_value);
    const parsedIsEnabled = is_enabled !== undefined ? Boolean(is_enabled) : true;
    const updatedBy = BigInt(req.user.id);
    const isGlobal =
      company_id === undefined ||
      company_id === null ||
      company_id === "" ||
      company_id === "global" ||
      company_id === "null";

    const saved = await prisma.$transaction(async (tx) => {
      const targetCid = isGlobal ? null : company_id;
      const mergedMap = {};
      for (const key of [
        "MAX_USERS",
        "MAX_ADMINS",
        "MAX_CLEANERS",
        "MAX_SUPERVISORS",
      ]) {
        mergedMap[key] = await getEffectiveLimit(tx, targetCid, key);
      }
      if (mergedMap[limit_key] !== undefined) {
        mergedMap[limit_key] = {
          ...mergedMap[limit_key],
          limit_value: parsedLimitValue,
          is_enabled: parsedIsEnabled,
        };
      }
      const check = validateLimitConsistency(mergedMap);
      if (!check.valid) {
        const err = new Error(check.error.message);
        err.statusCode = 400;
        err.payload = check.error;
        throw err;
      }

      if (isGlobal) {
        const existingGlobal = await tx.system_limits.findFirst({
          where: { company_id: null, limit_key },
        });

        if (existingGlobal) {
          return tx.system_limits.update({
            where: { id: existingGlobal.id },
            data: {
              limit_value: parsedLimitValue,
              current_value: 0,
              is_enabled: parsedIsEnabled,
              updated_by: updatedBy,
              updated_at: new Date(),
            },
          });
        }

        return tx.system_limits.create({
          data: {
            company_id: null,
            limit_key,
            limit_value: parsedLimitValue,
            current_value: 0,
            is_enabled: parsedIsEnabled,
            updated_by: updatedBy,
          },
        });
      }

      const companyBigInt = BigInt(company_id);
      const liveUsage = await getLiveUsageMap(tx, companyBigInt);
      const liveCurrent = liveUsage[limit_key] ?? 0;

      const existingCompany = await tx.system_limits.findFirst({
        where: { company_id: companyBigInt, limit_key },
      });

      if (existingCompany) {
        return tx.system_limits.update({
          where: { id: existingCompany.id },
          data: {
            limit_value: parsedLimitValue,
            current_value: liveCurrent,
            is_enabled: parsedIsEnabled,
            updated_by: updatedBy,
            updated_at: new Date(),
          },
        });
      }

      return tx.system_limits.create({
        data: {
          company_id: companyBigInt,
          limit_key,
          limit_value: parsedLimitValue,
          current_value: liveCurrent,
          is_enabled: parsedIsEnabled,
          updated_by: updatedBy,
        },
      });
    });

    return res.status(200).json({
      success: true,
      data: serializeBigInt(saved),
    });
  } catch (error) {
    if (error.statusCode === 400 && error.payload) {
      return res.status(400).json(error.payload);
    }
    console.error("Error setting limit:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to set limit",
      details: error.message,
    });
  }
};

// 4. Bulk Set Limits for a Company (Super Admin Only)
export const bulkSetLimits = async (req, res) => {
  try {
    const { company_id, limits } = req.body || {};

    if (
      company_id === undefined ||
      company_id === null ||
      company_id === "" ||
      company_id === "global" ||
      company_id === "null"
    ) {
      return res.status(400).json({
        success: false,
        code: "INVALID_COMPANY_ID",
        message: "A valid company_id is required for bulk-set.",
      });
    }

    if (!Array.isArray(limits) || limits.length === 0) {
      return res.status(400).json({
        success: false,
        code: "INVALID_LIMITS_PAYLOAD",
        message: "limits must be a non-empty array.",
      });
    }

    for (const item of limits) {
      if (!CANONICAL_LIMIT_KEYS.includes(item?.limit_key)) {
        return res.status(400).json({
          success: false,
          code: "INVALID_LIMIT_KEY",
          message: `Invalid limit_key: ${item?.limit_key}`,
        });
      }
      if (!isValidNonNegInt(item?.limit_value)) {
        return res.status(400).json({
          success: false,
          code: "INVALID_LIMIT_VALUE",
          message: `limit_value for ${item.limit_key} must be a non-negative integer.`,
        });
      }
    }

    const companyBigInt = BigInt(company_id);
    const updatedBy = BigInt(req.user.id);

    const results = await prisma.$transaction(async (tx) => {
      const mergedMap = {};
      for (const key of [
        "MAX_USERS",
        "MAX_ADMINS",
        "MAX_CLEANERS",
        "MAX_SUPERVISORS",
      ]) {
        mergedMap[key] = await getEffectiveLimit(tx, company_id, key);
      }
      for (const item of limits) {
        if (mergedMap[item.limit_key] !== undefined) {
          mergedMap[item.limit_key] = {
            ...mergedMap[item.limit_key],
            limit_value: Number(item.limit_value),
            is_enabled:
              item.is_enabled !== undefined ? Boolean(item.is_enabled) : true,
          };
        }
      }
      const check = validateLimitConsistency(mergedMap);
      if (!check.valid) {
        const err = new Error(check.error.message);
        err.statusCode = 400;
        err.payload = check.error;
        throw err;
      }

      const liveUsage = await getLiveUsageMap(tx, companyBigInt);
      const savedRows = [];

      for (const item of limits) {
        const key = item.limit_key;
        const val = Number(item.limit_value);
        const enabled =
          item.is_enabled !== undefined ? Boolean(item.is_enabled) : true;
        const liveCurrent = liveUsage[key] ?? 0;

        const row = await tx.system_limits.upsert({
          where: {
            company_id_limit_key: {
              company_id: companyBigInt,
              limit_key: key,
            },
          },
          update: {
            limit_value: val,
            current_value: liveCurrent,
            is_enabled: enabled,
            updated_by: updatedBy,
            updated_at: new Date(),
          },
          create: {
            company_id: companyBigInt,
            limit_key: key,
            limit_value: val,
            current_value: liveCurrent,
            is_enabled: enabled,
            updated_by: updatedBy,
          },
        });
        savedRows.push(row);
      }

      return savedRows;
    });

    return res.status(200).json({
      success: true,
      company_id: String(company_id),
      data: serializeBigInt(results),
    });
  } catch (error) {
    if (error.statusCode === 400 && error.payload) {
      return res.status(400).json(error.payload);
    }
    console.error("Error bulk-setting limits:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to bulk-set limits",
      details: error.message,
    });
  }
};

// 5. Reconcile Cached current_value Against Live DB Counts (Super Admin Only)
export const reconcileCompanyLimits = async (req, res) => {
  try {
    const { companyId } = req.params;
    const provisionMissing = Boolean(req.body?.provisionMissing);

    if (!companyId || isNaN(Number(companyId))) {
      return res.status(400).json({
        success: false,
        message: "Valid numeric companyId parameter is required.",
      });
    }

    const companyBigInt = BigInt(companyId);
    const updatedBy = BigInt(req.user.id);

    const summary = await prisma.$transaction(async (tx) => {
      const [existingRows, liveUsage] = await Promise.all([
        tx.system_limits.findMany({ where: { company_id: companyBigInt } }),
        getLiveUsageMap(tx, companyBigInt),
      ]);

      const existingMap = new Map(existingRows.map((r) => [r.limit_key, r]));
      const before = {};
      const after = {};
      const provisionedKeys = [];

      for (const key of CANONICAL_LIMIT_KEYS) {
        const existing = existingMap.get(key);
        const liveVal = liveUsage[key] ?? 0;

        if (existing) {
          before[key] = existing.current_value;
          await tx.system_limits.update({
            where: { id: existing.id },
            data: {
              current_value: liveVal,
              updated_by: updatedBy,
              updated_at: new Date(),
            },
          });
          after[key] = liveVal;
        } else if (provisionMissing) {
          const eff = await getEffectiveLimit(tx, companyBigInt, key);
          before[key] = null;
          await tx.system_limits.create({
            data: {
              company_id: companyBigInt,
              limit_key: key,
              limit_value: eff.limit_value,
              current_value: liveVal,
              is_enabled: eff.is_enabled,
              updated_by: updatedBy,
            },
          });
          after[key] = liveVal;
          provisionedKeys.push(key);
        }
      }

      return { before, after, provisioned_keys: provisionedKeys };
    });

    return res.status(200).json({
      success: true,
      company_id: String(companyId),
      ...summary,
    });
  } catch (error) {
    console.error("Error reconciling limits:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to reconcile company limits",
      details: error.message,
    });
  }
};
