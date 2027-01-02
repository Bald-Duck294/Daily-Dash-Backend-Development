import prisma from "../config/prismaClient.mjs";
import {
  getEffectiveLimit,
  getLiveEntityCount,
  createLimitError,
} from "../services/systemLimitService.js";

/**
 * Fast-fail middleware that checks live company usage against effective limit
 * before expensive downstream work (e.g., Cloudinary image uploads).
 * Does NOT attach req.systemLimitId; controllers enforce atomically inside $transaction.
 */
export const checkLimit = (limitKey) => {
  return async (req, res, next) => {
    try {
      const companyId =
        req.user?.company_id || req.body?.company_id || req.query?.companyId;

      if (!companyId) {
        return next();
      }

      const effective = await getEffectiveLimit(prisma, companyId, limitKey);
      if (!effective.is_enabled) {
        return next();
      }

      const liveCount = await getLiveEntityCount(prisma, companyId, limitKey);
      if (liveCount >= effective.limit_value) {
        const err = createLimitError({
          limitKey,
          limitValue: effective.limit_value,
          currentValue: liveCount,
          attemptedValue: liveCount + 1,
        });
        return res.status(403).json(err.payload);
      }

      return next();
    } catch (error) {
      console.error(`Limit Middleware Error [${limitKey}]:`, error);
      return res.status(500).json({
        success: false,
        error: "Error validating system limits.",
      });
    }
  };
};
