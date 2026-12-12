import express from "express";
import { verifyToken } from "../middlewares/authMiddleware.js";
import { requireCompanyFeature } from "../middlewares/featureMiddleware.js";
import {
  createCleaningRequest,
  getCleaningRequests,
  getToiletCleaners,
  assignCleaningTask,
  updateCleaningRequestStatus,
  getCleaningRequestStats,
} from "../controller/cleaningRequestController.js";

const router = express.Router();

// Allow public POST for citizen app submission; protect dashboard/management operations with token
router.post("/", createCleaningRequest);

// Protected routes (dashboard & supervisor operations)
router.get("/", verifyToken, requireCompanyFeature("cleaning_requests"), getCleaningRequests);
router.get("/cleaners", verifyToken, requireCompanyFeature("cleaning_requests"), getToiletCleaners);
router.post("/assign", verifyToken, requireCompanyFeature("cleaning_requests"), assignCleaningTask);
router.put("/:id/status", verifyToken, requireCompanyFeature("cleaning_requests"), updateCleaningRequestStatus);
router.get("/stats", verifyToken, requireCompanyFeature("cleaning_requests"), getCleaningRequestStats);

export default router;
