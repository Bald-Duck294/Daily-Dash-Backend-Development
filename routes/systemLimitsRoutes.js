import express from "express";
import {
  setLimit,
  getLimits,
  getDefaultLimits,
  bulkSetLimits,
  reconcileCompanyLimits,
} from "../controller/systemLimitsController.js";
import { verifyToken, requireRole } from "../middlewares/authMiddleware.js";

const router = express.Router();

router.get("/", verifyToken, getLimits);
router.get("/defaults", verifyToken, getDefaultLimits);
router.post("/set", verifyToken, requireRole([1]), setLimit);
router.post("/bulk-set", verifyToken, requireRole([1]), bulkSetLimits);
router.post(
  "/reconcile/:companyId",
  verifyToken,
  requireRole([1]),
  reconcileCompanyLimits,
);

export default router;
