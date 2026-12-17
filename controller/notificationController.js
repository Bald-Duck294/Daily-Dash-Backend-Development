import {
  listUserNotifications,
  getUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
  getUserNotificationPreferences,
  updateUserNotificationPreferences,
  getCompanyNotificationPreferences,
  updateCompanyNotificationPreferences,
  getCompanyNotificationRule,
  clearUserNotification,
  clearAllUserNotifications,
} from "../services/notificationService.js";

export const getNotificationsHandler = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    const { unreadOnly, bellOnly, page, limit } = req.query;
    const data = await listUserNotifications({
      userId,
      unreadOnly: unreadOnly === "true",
      bellOnly: bellOnly === "true",
      page: page || 1,
      limit: limit || 20,
    });
    return res.status(200).json({ success: true, ...data });
  } catch (error) {
    console.error("[NOTIF] getNotificationsHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getUnreadCountHandler = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    const unreadCount = await getUnreadNotificationCount(userId);
    return res.status(200).json({ success: true, unreadCount });
  } catch (error) {
    console.error("[NOTIF] getUnreadCountHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const markReadHandler = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    const unreadCount = await markNotificationRead(userId, req.params.id);
    return res.status(200).json({ success: true, unreadCount });
  } catch (error) {
    console.error("[NOTIF] markReadHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const markAllReadHandler = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    const unreadCount = await markAllNotificationsRead(userId);
    return res.status(200).json({ success: true, unreadCount });
  } catch (error) {
    console.error("[NOTIF] markAllReadHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getUserPreferencesHandler = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    const companyId =
      req.query.companyId || req.query.company_id || req.user?.company_id || null;
    const prefs = await getUserNotificationPreferences({ userId, companyId });
    return res.status(200).json({ success: true, data: prefs });
  } catch (error) {
    console.error("[NOTIF] getUserPreferencesHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const updateUserPreferencesHandler = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    const companyId =
      req.body.company_id ||
      req.query.companyId ||
      req.user?.company_id ||
      null;
    const { push_enabled, email_enabled, preferences } = req.body;
    const prefs = await updateUserNotificationPreferences({
      userId,
      companyId,
      pushEnabled: push_enabled,
      emailEnabled: email_enabled,
      preferences,
    });
    return res.status(200).json({ success: true, data: prefs });
  } catch (error) {
    console.error("[NOTIF] updateUserPreferencesHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getCompanyPreferencesHandler = async (req, res) => {
  try {
    const companyId = req.params.companyId;
    if (!companyId) {
      return res
        .status(400)
        .json({ success: false, message: "companyId is required" });
    }
    const prefs = await getCompanyNotificationPreferences(companyId);
    return res.status(200).json({ success: true, data: prefs });
  } catch (error) {
    console.error("[NOTIF] getCompanyPreferencesHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const updateCompanyPreferencesHandler = async (req, res) => {
  try {
    if (Number(req.user?.role_id) !== 1) {
      return res.status(403).json({
        success: false,
        message: "Only Super Admin can configure company notification access",
      });
    }
    const companyId = req.params.companyId;
    const { enabled_categories, rule_configs } = req.body;
    const prefs = await updateCompanyNotificationPreferences({
      companyId,
      enabledCategories: enabled_categories,
      ruleConfigs: rule_configs,
      updatedBy: req.user?.id || null,
    });
    return res.status(200).json({ success: true, data: prefs });
  } catch (error) {
    console.error("[NOTIF] updateCompanyPreferencesHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getCompanyNotificationRuleHandler = async (req, res) => {
  try {
    const { companyId, event, ...context } = req.query;
    if (!companyId || !event) {
      return res.status(400).json({
        success: false,
        message: "companyId and event query params are required",
      });
    }
    const rule = await getCompanyNotificationRule(companyId, event, context);
    return res.status(200).json({ success: true, data: rule });
  } catch (error) {
    console.error("[NOTIF] getCompanyNotificationRuleHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const clearNotificationHandler = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    const unreadCount = await clearUserNotification(userId, req.params.id);
    return res.status(200).json({ success: true, unreadCount });
  } catch (error) {
    console.error("[NOTIF] clearNotificationHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const clearAllNotificationsHandler = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    const unreadCount = await clearAllUserNotifications(userId);
    return res.status(200).json({ success: true, unreadCount });
  } catch (error) {
    console.error("[NOTIF] clearAllNotificationsHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
