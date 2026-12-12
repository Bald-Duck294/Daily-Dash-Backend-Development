import {
  SYSTEM_MODULES_CATALOG,
  FEATURE_KEY_ALIASES,
  normalizeFeatureKey,
  getAllResolvedCompaniesFeatures,
  getResolvedCompanyFeatures,
  setCompanyFeatureState,
} from "../services/featureManagementService.js";

export const serializeBigInt = (obj) => {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === "bigint") return obj.toString();
  if (Array.isArray(obj)) return obj.map(serializeBigInt);
  if (typeof obj === "object") {
    return Object.fromEntries(
      Object.entries(obj).map(([key, value]) => [key, serializeBigInt(value)]),
    );
  }
  return obj;
};

export const SUPPORTED_FEATURES = [
  ...SYSTEM_MODULES_CATALOG.map((m) => m.key),
  ...Object.keys(FEATURE_KEY_ALIASES),
];

/**
 * 1. GET /api/feature-management/companies
 * Super Admin only (role_id === 1): List all companies with their modules & behavioral features
 */
export const getAllCompaniesFeatures = async (req, res) => {
  try {
    const userRole = Number(req.user?.role_id);
    if (userRole !== 1) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: Super Admin access required.",
      });
    }

    const { catalog, companies } = await getAllResolvedCompaniesFeatures();

    return res.status(200).json({
      success: true,
      catalog,
      data: companies,
      total: companies.length,
    });
  } catch (error) {
    console.error("Error in getAllCompaniesFeatures:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 2. GET /api/feature-management/company/:companyId
 * Get resolved modules & features for a specific company
 */
export const getCompanyFeatures = async (req, res) => {
  try {
    const companyId =
      req.params.companyId || req.query.company_id || req.user?.company_id;

    if (!companyId) {
      return res.status(400).json({
        success: false,
        message: "company_id is required",
      });
    }

    const resolved = await getResolvedCompanyFeatures(companyId);

    return res.status(200).json({
      success: true,
      ...resolved,
    });
  } catch (error) {
    console.error("Error in getCompanyFeatures:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * 3. POST /api/feature-management/toggle
 * Super Admin only: Toggle a module or behavioral feature (with optional config/threshold)
 */
export const toggleCompanyFeature = async (req, res) => {
  try {
    const userRole = Number(req.user?.role_id);
    if (userRole !== 1) {
      return res.status(403).json({
        success: false,
        message:
          "Forbidden: Only Super Admin (role_id 1) can configure organization feature access.",
      });
    }

    const { company_id, feature_key, is_active, threshold, config } = req.body;

    if (!company_id) {
      return res.status(400).json({
        success: false,
        message: "company_id is required",
      });
    }

    const canonicalKey = normalizeFeatureKey(feature_key);
    const catalogItem = SYSTEM_MODULES_CATALOG.find((m) => m.key === canonicalKey);
    if (!feature_key || !catalogItem) {
      return res.status(400).json({
        success: false,
        message: `Invalid feature_key '${feature_key}'. Allowed keys: ${SYSTEM_MODULES_CATALOG.map((m) => m.key).join(", ")}`,
      });
    }

    let nextConfig =
      config && typeof config === "object" ? { ...config } : undefined;

    if (canonicalKey === "auto_dispatch" && threshold !== undefined) {
      const thresholdNum = Math.max(1, parseInt(threshold, 10) || 3);
      nextConfig = { ...(nextConfig || {}), threshold: thresholdNum };
    }

    const { company_module } = await setCompanyFeatureState({
      companyId: company_id,
      featureKey: canonicalKey,
      isActive: Boolean(is_active),
      config: nextConfig,
      updatedBy: req.user?.id || null,
    });

    const resolved = await getResolvedCompanyFeatures(company_id);

    return res.status(200).json({
      success: true,
      message: `${catalogItem.kind === "feature" ? "Feature" : "Module"} '${canonicalKey}' successfully ${Boolean(is_active) ? "enabled" : "disabled"} for company #${company_id}`,
      data: {
        company_id: company_id.toString(),
        feature_key: canonicalKey,
        is_active: company_module.is_active,
        config: company_module.config,
        threshold:
          canonicalKey === "auto_dispatch"
            ? company_module.config?.threshold ?? 3
            : undefined,
        updated_at: company_module.updated_at,
        modules: resolved.modules,
        features: resolved.features,
      },
    });
  } catch (error) {
    console.error("Error in toggleCompanyFeature:", error);
    return res
      .status(error.statusCode || 500)
      .json({ success: false, message: error.message });
  }
};
