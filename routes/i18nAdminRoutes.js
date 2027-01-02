import express from "express";
import { verifyToken, requireRole } from "../middlewares/authMiddleware.js";
import {
  getAdminLanguages,
  updateAdminLanguages,
  uploadBundle,
  exportBundle,
} from "../controller/i18nAdminController.js";

const router = express.Router();

router.get("/languages", verifyToken, requireRole([1]), getAdminLanguages);
router.put("/languages", verifyToken, requireRole([1]), updateAdminLanguages);
router.post("/upload", verifyToken, requireRole([1, 2]), uploadBundle);
router.get("/export", verifyToken, requireRole([1, 2]), exportBundle);

export default router;
