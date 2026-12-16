import prisma from "../config/prismaClient.mjs";
import {
  getTokensForUsers,
  sendPushNotification,
} from "./slaPenaltyNotificationService.js";

export const NOTIFICATION_CATALOG = [
  // Normal Event-Based Notifications (App & Dashboard)
  {
    key: "cleaning_requests",
    group: "events",
    label: "Cleaning Requests",
    description: "Task assignments, citizen requests, and cleaning completions",
    defaultEnabled: true,
  },
  {
    key: "sla_breach",
    group: "events",
    label: "Hygiene Score Breaches",
    description: "Alerts when a completed cleaning scores below the SLA threshold",
    defaultEnabled: true,
  },
  {
    key: "sla_escalation",
    group: "events",
    label: "SLA Escalations",
    description: "Retry reminders, escalation level-ups, and critical alerts",
    defaultEnabled: true,
  },
  {
    key: "sla_penalty",
    group: "events",
    label: "Penalty Bills & Compliance",
    description: "Contract compliance warnings and monthly penalty bills issued",
    defaultEnabled: true,
  },
  {
    key: "disputes",
    group: "events",
    label: "Billing Disputes",
    description: "Notifications when penalty disputes are raised or resolved",
    defaultEnabled: true,
  },
  // IoT Sensor-Based Notifications
  {
    key: "iot_odor_alert",
    group: "iot",
    label: "Odor Sensor Alerts (NH3 / H2S)",
    description: "High ammonia or H2S gas levels detected in a washroom",
    defaultEnabled: true,
  },
  {
    key: "iot_pir_auto_task",
    group: "iot",
    label: "PIR Footfall Auto-Cleaning",
    description: "High visitor traffic detected and automated cleaning task assigned",
    defaultEnabled: true,
  },
  {
    key: "iot_water_low",
    group: "iot",
    label: "Water Level Alerts",
    description: "Low or empty water tank alerts from washroom sensors",
    defaultEnabled: true,
  },
];

const CATALOG_MAP = new Map(NOTIFICATION_CATALOG.map((c) => [c.key, c]));

const serialize = (val) => {
  if (val === null || val === undefined) return val;
  if (typeof val === "bigint") return val.toString();
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) return val.map(serialize);
  if (typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = serialize(v);
    return out;
  }
  return val;
};

export function getDefaultCompanyCategories() {
  const out = {};
  for (const item of NOTIFICATION_CATALOG) {
    out[item.key] = item.defaultEnabled;
  }
  return out;
}

export async function getCompanyNotificationPreferences(companyId) {
  const defaults = getDefaultCompanyCategories();
  if (!prisma.company_notification_preferences) {
    return {
      company_id: String(companyId),
      enabled_categories: defaults,
      catalog: NOTIFICATION_CATALOG.map((item) => ({
        ...item,
        company_enabled: Boolean(defaults[item.key] !== false),
      })),
      updated_at: null,
    };
  }
  const companyBigInt = BigInt(companyId);
  const row = await prisma.company_notification_preferences.findUnique({
    where: { company_id: companyBigInt },
  });

  const saved =
    row?.enabled_categories && typeof row.enabled_categories === "object"
      ? row.enabled_categories
      : {};
  const enabledCategories = { ...defaults, ...saved };

  return {
    company_id: companyBigInt.toString(),
    enabled_categories: enabledCategories,
    catalog: NOTIFICATION_CATALOG.map((item) => ({
      ...item,
      company_enabled: Boolean(enabledCategories[item.key] !== false),
    })),
    updated_at: row?.updated_at ? row.updated_at.toISOString() : null,
  };
}

export async function updateCompanyNotificationPreferences({
  companyId,
  enabledCategories,
  updatedBy = null,
}) {
  const companyBigInt = BigInt(companyId);
  const defaults = getDefaultCompanyCategories();
  const sanitized = { ...defaults };

  if (enabledCategories && typeof enabledCategories === "object") {
    for (const key of Object.keys(defaults)) {
      if (key in enabledCategories) {
        sanitized[key] = Boolean(enabledCategories[key]);
      }
    }
  }

  await prisma.company_notification_preferences.upsert({
    where: { company_id: companyBigInt },
    update: {
      enabled_categories: sanitized,
      updated_by: updatedBy ? BigInt(updatedBy) : null,
    },
    create: {
      company_id: companyBigInt,
      enabled_categories: sanitized,
      updated_by: updatedBy ? BigInt(updatedBy) : null,
    },
  });

  return getCompanyNotificationPreferences(companyId);
}

export async function getUserNotificationPreferences({ userId, companyId = null }) {
  const userBigInt = BigInt(userId);
  const [userRow, companyPrefs] = await Promise.all([
    prisma.user_notification_preferences
      ? prisma.user_notification_preferences.findUnique({
          where: { user_id: userBigInt },
        })
      : Promise.resolve(null),
    companyId
      ? getCompanyNotificationPreferences(companyId)
      : Promise.resolve(null),
  ]);

  const savedPrefs =
    userRow?.preferences && typeof userRow.preferences === "object"
      ? userRow.preferences
      : {};

  // Strictly intersect with company-enabled categories
  const availableCategories = NOTIFICATION_CATALOG.filter((item) => {
    if (!companyPrefs) return true;
    return companyPrefs.enabled_categories[item.key] !== false;
  }).map((item) => {
    const userCat = savedPrefs[item.key] || {};
    return {
      ...item,
      push: userCat.push !== undefined ? Boolean(userCat.push) : true,
      in_app: userCat.in_app !== undefined ? Boolean(userCat.in_app) : true,
    };
  });

  return {
    user_id: userBigInt.toString(),
    push_enabled: userRow ? Boolean(userRow.push_enabled) : true,
    email_enabled: userRow ? Boolean(userRow.email_enabled) : true,
    available_categories: availableCategories,
    preferences: availableCategories.reduce((acc, c) => {
      acc[c.key] = { push: c.push, in_app: c.in_app };
      return acc;
    }, {}),
  };
}

export async function updateUserNotificationPreferences({
  userId,
  companyId = null,
  pushEnabled,
  emailEnabled,
  preferences,
}) {
  const userBigInt = BigInt(userId);
  const existing = await prisma.user_notification_preferences.findUnique({
    where: { user_id: userBigInt },
  });
  const companyPrefs = companyId
    ? await getCompanyNotificationPreferences(companyId)
    : null;

  const currentPrefs =
    existing?.preferences && typeof existing.preferences === "object"
      ? { ...existing.preferences }
      : {};

  if (preferences && typeof preferences === "object") {
    for (const [key, val] of Object.entries(preferences)) {
      if (!CATALOG_MAP.has(key)) continue;
      // Ignore attempts to enable categories disabled at company level
      if (companyPrefs && companyPrefs.enabled_categories[key] === false) {
        continue;
      }
      if (val && typeof val === "object") {
        currentPrefs[key] = {
          push: val.push !== undefined ? Boolean(val.push) : true,
          in_app: val.in_app !== undefined ? Boolean(val.in_app) : true,
        };
      }
    }
  }

  await prisma.user_notification_preferences.upsert({
    where: { user_id: userBigInt },
    update: {
      ...(pushEnabled !== undefined ? { push_enabled: Boolean(pushEnabled) } : {}),
      ...(emailEnabled !== undefined
        ? { email_enabled: Boolean(emailEnabled) }
        : {}),
      preferences: currentPrefs,
    },
    create: {
      user_id: userBigInt,
      push_enabled: pushEnabled !== undefined ? Boolean(pushEnabled) : true,
      email_enabled: emailEnabled !== undefined ? Boolean(emailEnabled) : true,
      preferences: currentPrefs,
    },
  });

  return getUserNotificationPreferences({ userId, companyId });
}

/**
 * Central Notification Dispatcher:
 * 1. Checks company_notification_preferences (Super Admin gate)
 * 2. Checks per-user preferences (push_enabled + category push/in_app)
 * 3. Persists to `notifications` table (Dashboard Bell Inbox)
 * 4. Sends FCM Push to eligible user tokens
 */
export async function dispatchNotification({
  companyId,
  userIds = [],
  category,
  title,
  body,
  linkUrl = null,
  metadata = null,
  forceCritical = false,
}) {
  if (!companyId || !Array.isArray(userIds) || userIds.length === 0) {
    return { persisted: 0, pushed: 0, reason: "no_targets" };
  }

  const companyBigInt = BigInt(companyId);
  const uniqueUserIds = Array.from(
    new Set(userIds.map((id) => String(id)).filter(Boolean)),
  ).map((id) => BigInt(id));

  if (uniqueUserIds.length === 0) {
    return { persisted: 0, pushed: 0, reason: "no_targets" };
  }

  // 1. Company-level gate (Super Admin control)
  if (!forceCritical) {
    const companyPrefs = await getCompanyNotificationPreferences(companyId);
    if (companyPrefs.enabled_categories[category] === false) {
      return { persisted: 0, pushed: 0, reason: "disabled_for_company" };
    }
  }

  // 2. Fetch user preferences + fallback FCM tokens
  const [userPrefRows, targetUsers] = await Promise.all([
    prisma.user_notification_preferences.findMany({
      where: { user_id: { in: uniqueUserIds } },
    }),
    prisma.users.findMany({
      where: { id: { in: uniqueUserIds }, deleted_at: null },
      select: { id: true, fcm_token: true },
    }),
  ]);

  const prefByUser = new Map(userPrefRows.map((p) => [p.user_id.toString(), p]));
  const inAppRows = [];
  const pushTargetUsers = [];

  for (const u of targetUsers) {
    const uid = u.id.toString();
    const uPref = prefByUser.get(uid);
    const catPref = uPref?.preferences?.[category] || {};

    const allowInApp = catPref.in_app !== false || forceCritical;
    const allowPush =
      (uPref ? Boolean(uPref.push_enabled) : true) &&
      (catPref.push !== false || forceCritical);

    if (allowInApp) {
      inAppRows.push({
        company_id: companyBigInt,
        user_id: u.id,
        category: String(category || "general"),
        title: String(title || "Notification").slice(0, 255),
        body: String(body || ""),
        link_url: linkUrl ? String(linkUrl).slice(0, 500) : null,
        metadata: metadata ?? undefined,
      });
    }

    if (allowPush) {
      pushTargetUsers.push(u);
    }
  }

  // 3. Persist to Dashboard Inbox
  if (inAppRows.length > 0) {
    await prisma.notifications.createMany({ data: inAppRows });
  }

  // 4. Send FCM Push
  let pushedCount = 0;
  if (pushTargetUsers.length > 0) {
    const tokens = await getTokensForUsers(pushTargetUsers);
    if (tokens.length > 0) {
      const results = await Promise.allSettled(
        tokens.map((token) =>
          sendPushNotification(token, {
            title,
            body,
            data: {
              category: String(category || ""),
              link_url: linkUrl || "",
              company_id: companyBigInt.toString(),
              ...(metadata && typeof metadata === "object"
                ? Object.fromEntries(
                    Object.entries(metadata).map(([k, v]) => [k, String(v ?? "")]),
                  )
                : {}),
            },
          }),
        ),
      );
      pushedCount = results.filter(
        (r) => r.status === "fulfilled" && r.value?.success,
      ).length;
    }
  }

  return { persisted: inAppRows.length, pushed: pushedCount };
}

export async function listUserNotifications({
  userId,
  unreadOnly = false,
  bellOnly = false,
  page = 1,
  limit = 20,
}) {
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
  const safePage = Math.max(1, Number(page) || 1);

  if (!prisma.notifications) {
    return {
      items: [],
      total: 0,
      unreadCount: 0,
      page: safePage,
      limit: safeLimit,
    };
  }

  const userBigInt = BigInt(userId);
  const where = {
    user_id: userBigInt,
    ...(unreadOnly ? { is_read: false } : {}),
  };

  if (bellOnly) {
    const prefRow = await prisma.user_notification_preferences
      .findUnique({
        where: { user_id: userBigInt },
        select: { preferences: true },
      })
      .catch(() => null);
    const prefs = prefRow?.preferences && typeof prefRow.preferences === "object"
      ? prefRow.preferences
      : {};
    if (prefs._bell_cleared_at) {
      const clearedAt = new Date(prefs._bell_cleared_at);
      if (!Number.isNaN(clearedAt.getTime())) {
        where.created_at = { gt: clearedAt };
      }
    }
    if (Array.isArray(prefs._bell_dismissed_ids) && prefs._bell_dismissed_ids.length > 0) {
      const dismissedBigInts = prefs._bell_dismissed_ids
        .map((id) => {
          try {
            return BigInt(id);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      if (dismissedBigInts.length > 0) {
        where.id = { notIn: dismissedBigInts };
      }
    }
  }

  const [items, total, unreadCount] = await Promise.all([
    prisma.notifications.findMany({
      where,
      orderBy: { created_at: "desc" },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    }),
    prisma.notifications.count({ where }),
    prisma.notifications.count({
      where: { user_id: userBigInt, is_read: false },
    }),
  ]);

  return {
    items: serialize(items),
    total,
    unreadCount,
    page: safePage,
    limit: safeLimit,
  };
}

export async function getUnreadNotificationCount(userId) {
  if (!prisma.notifications) return 0;
  return prisma.notifications.count({
    where: { user_id: BigInt(userId), is_read: false },
  });
}

export async function markNotificationRead(userId, notificationId) {
  const userBigInt = BigInt(userId);
  await prisma.notifications.updateMany({
    where: { id: BigInt(notificationId), user_id: userBigInt },
    data: { is_read: true, read_at: new Date() },
  });
  return getUnreadNotificationCount(userId);
}

export async function markAllNotificationsRead(userId) {
  await prisma.notifications.updateMany({
    where: { user_id: BigInt(userId), is_read: false },
    data: { is_read: true, read_at: new Date() },
  });
  return 0;
}

/**
 * Best-effort persistence of in-app notifications for dispatchers that already
 * handle their own custom FCM payloads (SLA, cleaning tasks, penalties, disputes).
 * Respects company-level category access and per-user `in_app` preferences.
 */
export async function persistInAppNotifications({
  companyId,
  userIds = [],
  category = "general",
  title,
  body,
  linkUrl = null,
  metadata = null,
}) {
  try {
    if (!companyId || !Array.isArray(userIds) || userIds.length === 0) return 0;
    const companyBigInt = BigInt(companyId);
    const uniqueIds = Array.from(
      new Set(userIds.map((id) => String(id)).filter(Boolean)),
    ).map((id) => BigInt(id));
    if (uniqueIds.length === 0) return 0;

    const companyPrefs = await getCompanyNotificationPreferences(companyId);
    if (companyPrefs?.enabled_categories?.[category] === false) {
      return 0;
    }

    const userPrefRows = await prisma.user_notification_preferences.findMany({
      where: { user_id: { in: uniqueIds } },
    });
    const prefByUser = new Map(
      userPrefRows.map((p) => [p.user_id.toString(), p]),
    );

    const rows = [];
    for (const uid of uniqueIds) {
      const uPref = prefByUser.get(uid.toString());
      const catPref = uPref?.preferences?.[category] || {};
      if (catPref.in_app === false) continue;
      rows.push({
        company_id: companyBigInt,
        user_id: uid,
        category: String(category).slice(0, 50),
        title: String(title || "Notification").slice(0, 255),
        body: String(body || ""),
        link_url: linkUrl ? String(linkUrl).slice(0, 500) : null,
        metadata: metadata ?? undefined,
      });
    }

    if (rows.length === 0) return 0;
    await prisma.notifications.createMany({ data: rows });
    return rows.length;
  } catch (err) {
    console.warn("⚠️ [NOTIF] persistInAppNotifications failed:", err.message);
    return 0;
  }
}

export async function clearUserNotification(userId, notificationId) {
  const userBigInt = BigInt(userId);
  if (prisma.notifications) {
    await prisma.notifications.updateMany({
      where: { id: BigInt(notificationId), user_id: userBigInt, is_read: false },
      data: { is_read: true, read_at: new Date() },
    });
  }

  const existing = await prisma.user_notification_preferences.findUnique({
    where: { user_id: userBigInt },
  });
  const currentPrefs =
    existing?.preferences && typeof existing.preferences === "object"
      ? { ...existing.preferences }
      : {};
  const dismissed = Array.isArray(currentPrefs._bell_dismissed_ids)
    ? [...currentPrefs._bell_dismissed_ids]
    : [];
  const idStr = String(notificationId);
  if (!dismissed.includes(idStr)) {
    dismissed.push(idStr);
  }
  currentPrefs._bell_dismissed_ids = dismissed.slice(-100);

  await prisma.user_notification_preferences.upsert({
    where: { user_id: userBigInt },
    update: { preferences: currentPrefs },
    create: {
      user_id: userBigInt,
      push_enabled: true,
      email_enabled: true,
      preferences: currentPrefs,
    },
  });

  return getUnreadNotificationCount(userId);
}

export async function clearAllUserNotifications(userId) {
  const userBigInt = BigInt(userId);
  if (prisma.notifications) {
    await prisma.notifications.updateMany({
      where: { user_id: userBigInt, is_read: false },
      data: { is_read: true, read_at: new Date() },
    });
  }

  const existing = await prisma.user_notification_preferences.findUnique({
    where: { user_id: userBigInt },
  });
  const currentPrefs =
    existing?.preferences && typeof existing.preferences === "object"
      ? { ...existing.preferences }
      : {};
  currentPrefs._bell_cleared_at = new Date().toISOString();
  currentPrefs._bell_dismissed_ids = [];

  await prisma.user_notification_preferences.upsert({
    where: { user_id: userBigInt },
    update: { preferences: currentPrefs },
    create: {
      user_id: userBigInt,
      push_enabled: true,
      email_enabled: true,
      preferences: currentPrefs,
    },
  });

  return 0;
}

/**
 * Returns the cutoff Date for active FCM tokens (default 72h / 3 days, configurable via FCM_TOKEN_TTL_HOURS).
 * Tokens not refreshed within this window are treated as expired/stale so abandoned logins stop receiving pushes.
 */
export function getTokenFreshnessCutoff() {
  const ttlHours = Number(process.env.FCM_TOKEN_TTL_HOURS || 72);
  return new Date(Date.now() - ttlHours * 60 * 60 * 1000);
}

/**
 * Filters userIds to only those eligible to receive FCM push notifications
 * for the given category based on company_notification_preferences and
 * user_notification_preferences (master push_enabled + category push).
 */
export async function filterPushEligibleUserIds({
  companyId = null,
  userIds = [],
  category = "general",
}) {
  try {
    if (!Array.isArray(userIds) || userIds.length === 0) return [];
    const uniqueIds = Array.from(
      new Set(userIds.map((id) => String(id)).filter(Boolean)),
    ).map((id) => BigInt(id));
    if (uniqueIds.length === 0) return [];

    if (companyId) {
      const companyPrefs = await getCompanyNotificationPreferences(companyId);
      if (companyPrefs?.enabled_categories?.[category] === false) {
        return [];
      }
    }

    const userPrefRows = await prisma.user_notification_preferences.findMany({
      where: { user_id: { in: uniqueIds } },
    });
    const prefByUser = new Map(
      userPrefRows.map((p) => [p.user_id.toString(), p]),
    );

    return uniqueIds.filter((uid) => {
      const uPref = prefByUser.get(uid.toString());
      if (!uPref) return true;
      if (!Boolean(uPref.push_enabled)) return false;
      const catPref = uPref.preferences?.[category];
      if (catPref && catPref.push === false) return false;
      return true;
    });
  } catch (err) {
    console.warn("⚠️ [NOTIF] filterPushEligibleUserIds failed:", err.message);
    return userIds.map((id) => BigInt(id));
  }
}
