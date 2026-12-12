import { isFeatureEnabled } from "../services/featureManagementService.js";

/**
 * Express middleware that enforces company-level module entitlement.
 * Super Admins (role_id === 1) bypass company-level locks so they can inspect & configure disabled modules.
 */
export const requireCompanyFeature = (featureKey) => {
  return async (req, res, next) => {
    try {
      if (Number(req.user?.role_id) === 1) {
        return next();
      }

      const companyId =
        req.params?.companyId ||
        req.query?.company_id ||
        req.query?.companyId ||
        req.body?.company_id ||
        req.body?.companyId ||
        req.user?.company_id;

      if (!companyId) {
        return next();
      }

      const enabled = await isFeatureEnabled(companyId, featureKey);
      if (!enabled) {
        return res.status(403).json({
          success: false,
          code: "MODULE_DISABLED",
          feature_key: featureKey,
          message: `The "${featureKey}" module is disabled for this organization.`,
        });
      }

      return next();
    } catch (error) {
      console.error(`Error in requireCompanyFeature(${featureKey}):`, error);
      return next();
    }
  };
};
