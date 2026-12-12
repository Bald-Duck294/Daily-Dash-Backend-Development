import express from "express";
import { verifyToken } from "../middlewares/authMiddleware.js";
import { requireCompanyFeature } from "../middlewares/featureMiddleware.js";
import {
  getContractsHandler,
  saveContractHandler,
  calibrateBudgetsHandler,
  getExclusionsHandler,
  createExclusionHandler,
  deleteExclusionHandler,
  getShadowBillHandler,
  finalizeBillHandler,
  getShadowBillPdfHandler,
  getBillsHandler,
  getDisputesHandler,
  createDisputeHandler,
  resolveDisputeHandler,
  withdrawDisputeHandler,
} from "../controller/facilitySlaController.js";

const router = express.Router();

router.use(verifyToken);
router.use(requireCompanyFeature("sla_penalty"));

// Contracts & Budget Calibration
router.get("/contracts", getContractsHandler);
router.post("/contracts", saveContractHandler);
router.post("/contracts/:id/calibrate-budgets", calibrateBudgetsHandler);

// Exclusion Calendar
router.get("/exclusions", getExclusionsHandler);
router.post("/exclusions", createExclusionHandler);
router.delete("/exclusions/:id", deleteExclusionHandler);

// Live Shadow Bill, Finalize Snapshot & PDF Export
router.get("/shadow-bill", getShadowBillHandler);
router.get("/shadow-bill/pdf", getShadowBillPdfHandler);
router.post("/bills/finalize", finalizeBillHandler);
router.get("/bills", getBillsHandler);

// Facility Bill Disputes & Refusal Workflow
router.get("/disputes", getDisputesHandler);
router.post("/bills/:billId/disputes", createDisputeHandler);
router.patch("/disputes/:disputeId/resolve", resolveDisputeHandler);
router.patch("/disputes/:disputeId/withdraw", withdrawDisputeHandler);

export default router;
