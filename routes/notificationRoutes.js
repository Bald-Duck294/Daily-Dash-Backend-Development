import express from "express";
import { verifyToken } from "../middlewares/authMiddleware.js";
import {
  getNotificationsHandler,
  getUnreadCountHandler,
  markReadHandler,
  markAllReadHandler,
  getUserPreferencesHandler,
  updateUserPreferencesHandler,
  getCompanyPreferencesHandler,
  updateCompanyPreferencesHandler,
} from "../controller/notificationController.js";

const router = express.Router();

router.use(verifyToken);

// User Notification Inbox
router.get("/", getNotificationsHandler);
router.get("/unread-count", getUnreadCountHandler);
router.post("/read-all", markAllReadHandler);
router.post("/:id/read", markReadHandler);

// User Preferences (strictly intersected with company-enabled categories)
router.get("/preferences", getUserPreferencesHandler);
router.put("/preferences", updateUserPreferencesHandler);

// Super Admin: Company-Level Notification Access
router.get("/company-preferences/:companyId", getCompanyPreferencesHandler);
router.put("/company-preferences/:companyId", updateCompanyPreferencesHandler);

export default router;
