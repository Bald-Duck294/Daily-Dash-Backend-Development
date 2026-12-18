import prisma from "../config/prismaClient.mjs";
import {
  getTokensForUsers,
  sendPushNotification,
} from "./slaPenaltyNotificationService.js";

export const AVAILABLE_TARGET_ROLES = [
  "cleaner",
  "supervisor",
  "admin",
  "facility_admin",
  "super_admin",
];

export const NOTIFICATION_CATALOG = [
  // Cleaning Activity (Mobile App)
  {
    key: "cleaning_started",
    group: "events",
    label: "Cleaning Started (Mobile App)",
    description: "Alert when a cleaner starts a washroom cleaning task or retry in the mobile app",
    defaultEnabled: false,
    defaultTargetRoles: ["supervisor"],
    defaultTitleTemplate: "Cleaning Task Started - {locationName}",
    defaultBodyTemplate: "{cleanerName} started cleaning at {locationName}.",
    defaultWebRedirectUrl: "/cleaners/{reviewId}",
    defaultAppRedirectScreen: "/cleaner-activities?locationId={locationId}&reviewId={reviewId}",
    defaultRoleAppRedirects: {
      cleaner: "/toilet-details?locationId={locationId}",
      supervisor: "/cleaner-activities?locationId={locationId}&reviewId={reviewId}",
    },
  },
  {
    key: "cleaning_completed",
    group: "events",
    label: "Cleaning Completed (Mobile App)",
    description: "Alert when a cleaner completes a washroom cleaning task or retry in the mobile app",
    defaultEnabled: true,
    defaultTargetRoles: ["supervisor", "admin"],
    defaultTitleTemplate: "Cleaning Completed - {locationName}",
    defaultBodyTemplate: "{cleanerName} completed cleaning at {locationName} with score {score}/10.",
    defaultWebRedirectUrl: "/cleaners/{reviewId}",
    defaultAppRedirectScreen: "/cleaner-activities?locationId={locationId}&reviewId={reviewId}",
    defaultRoleAppRedirects: {},
  },
  // Cleaning Requests (Bifurcated)
  {
    key: "cleaning_request_raised",
    group: "events",
    label: "Cleaning Request Raised (Citizen / User)",
    description: "Alert when a user/citizen submits a washroom cleaning request via QR/portal",
    defaultEnabled: true,
    defaultTargetRoles: ["supervisor", "admin"],
    defaultTitleTemplate: "New Cleaning Request - {locationName}",
    defaultBodyTemplate: "Cleaning request #{requestId} raised for {locationName} ({issueType}).",
    defaultWebRedirectUrl: "/cleaning-tasks?companyId={companyId}",
    defaultAppRedirectScreen: "/cleaner-activities?locationId={locationId}&requestId={requestId}",
    defaultRoleAppRedirects: {
      admin: "/citizen-requests",
      super_admin: "/citizen-requests",
      supervisor: "/cleaner-activities?locationId={locationId}&requestId={requestId}",
      cleaner: "/toilet-details?locationId={locationId}&requestId={requestId}",
    },
  },
  {
    key: "cleaning_task_assigned",
    group: "events",
    label: "Cleaning Task Assigned (Supervisor / Auto)",
    description: "Alert when a supervisor or auto-dispatch assigns a cleaning task to a cleaner",
    defaultEnabled: true,
    defaultTargetRoles: ["cleaner"],
    defaultTitleTemplate: "New Cleaning Task Assigned",
    defaultBodyTemplate: "You have been assigned cleaning task #{requestId} at {locationName}.",
    defaultWebRedirectUrl: "/cleaning-tasks?companyId={companyId}",
    defaultAppRedirectScreen: "/toilet-details?locationId={locationId}&requestId={requestId}",
    defaultRoleAppRedirects: {
      cleaner: "/toilet-details?locationId={locationId}&requestId={requestId}",
      supervisor: "/cleaner-activities?locationId={locationId}&requestId={requestId}",
      admin: "/citizen-requests",
    },
  },
  {
    key: "cleaning_request_resolved",
    group: "events",
    label: "Cleaning Request Resolved (Cleaner)",
    description: "Alert when a cleaner resolves/completes an assigned cleaning request",
    defaultEnabled: true,
    defaultTargetRoles: ["supervisor", "admin"],
    defaultTitleTemplate: "Washroom Cleaned & Ready - {locationName}",
    defaultBodyTemplate: "Cleaning request #{requestId} at {locationName} has been resolved by {cleanerName}.",
    defaultWebRedirectUrl: "/cleaning-tasks?companyId={companyId}",
    defaultAppRedirectScreen: "/my-cleaning-requests?locationId={locationId}&requestId={requestId}",
    defaultRoleAppRedirects: {
      supervisor: "/cleaner-activities?locationId={locationId}&requestId={requestId}",
      admin: "/citizen-requests",
    },
  },
  // SLA Breach, Retry & Escalations (Bifurcated)
  {
    key: "sla_breach",
    group: "events",
    label: "Hygiene Score Breach (Initial)",
    description: "Alert when a completed cleaning scores below the SLA threshold",
    defaultEnabled: true,
    defaultTargetRoles: ["cleaner", "supervisor"],
    defaultTitleTemplate: "Quality Alert: Re-cleaning Required - {locationName}",
    defaultBodyTemplate: "{locationName} scored {score}/10 (below threshold {threshold}). Immediate re-cleaning required.",
    defaultWebRedirectUrl: "/sla-logs",
    defaultAppRedirectScreen: "/toilet-details?locationId={locationId}&escalationId={escalationId}",
    defaultRoleAppRedirects: {
      cleaner: "/toilet-details?locationId={locationId}&escalationId={escalationId}",
      supervisor: "/cleaner-activities?locationId={locationId}&escalationId={escalationId}",
      admin: "/cleaner-activities?locationId={locationId}&escalationId={escalationId}",
    },
  },
  {
    key: "sla_retry_submitted",
    group: "events",
    label: "SLA Retry Submitted (App Breach Retry)",
    description: "Alert when a cleaner submits a retry cleaning attempt on an SLA breach",
    defaultEnabled: true,
    defaultTargetRoles: ["supervisor", "admin"],
    defaultTitleTemplate: "Cleaning Retry Submitted - {locationName}",
    defaultBodyTemplate: "{cleanerName} submitted retry #{attemptNo} at {locationName}.",
    defaultWebRedirectUrl: "/sla-logs",
    defaultAppRedirectScreen: "/cleaner-activities?locationId={locationId}",
    defaultRoleAppRedirects: {},
  },
  {
    key: "sla_restored",
    group: "events",
    label: "Cleanliness Verified / SLA Restored",
    description: "Alert when a retry cleaning meets or exceeds the SLA threshold",
    defaultEnabled: true,
    defaultTargetRoles: ["cleaner", "supervisor", "admin"],
    defaultTitleTemplate: "Cleanliness Verified: SLA Restored - {locationName}",
    defaultBodyTemplate: "Retry #{attemptNo} at {locationName} passed with score {score}/10.",
    defaultWebRedirectUrl: "/sla-logs",
    defaultAppRedirectScreen: "/cleaner-activities?locationId={locationId}&escalationId={escalationId}&reviewId={reviewId}",
    defaultRoleAppRedirects: {},
  },
  {
    key: "sla_retry_failed",
    group: "events",
    label: "SLA Retry Below Target",
    description: "Alert when a retry cleaning still scores below threshold with retries remaining",
    defaultEnabled: true,
    defaultTargetRoles: ["cleaner", "supervisor"],
    defaultTitleTemplate: "Re-cleaning Attempt #{attemptNo} Below Target - {locationName}",
    defaultBodyTemplate: "{locationName} scored {score}/10 (threshold {threshold}). Please re-clean.",
    defaultWebRedirectUrl: "/sla-logs",
    defaultAppRedirectScreen: "/toilet-details?locationId={locationId}&escalationId={escalationId}",
    defaultRoleAppRedirects: {
      cleaner: "/toilet-details?locationId={locationId}&escalationId={escalationId}",
      supervisor: "/cleaner-activities?locationId={locationId}&escalationId={escalationId}",
    },
  },
  {
    key: "sla_escalation",
    group: "events",
    label: "SLA Escalation Level-Up & Critical",
    description: "Escalation tier advancements (Level 2/3/4) and critical exhausted alerts",
    defaultEnabled: true,
    defaultTargetRoles: ["supervisor", "admin", "facility_admin"],
    defaultTitleTemplate: "SLA Escalation (Level {level}) - {locationName}",
    defaultBodyTemplate: "Incident #{escalationId} at {locationName} escalated to Level {level} (score {score}/10).",
    defaultWebRedirectUrl: "/sla-logs",
    defaultAppRedirectScreen: "/cleaner-activities?locationId={locationId}&escalationId={escalationId}",
    defaultRoleAppRedirects: {},
  },
  {
    key: "sla_manual_override",
    group: "events",
    label: "SLA Escalation Manually Resolved",
    description: "Alert when a supervisor or admin manually resolves an SLA escalation",
    defaultEnabled: true,
    defaultTargetRoles: ["cleaner", "admin"],
    defaultTitleTemplate: "Escalation Manually Resolved - {locationName}",
    defaultBodyTemplate: "{actorName} manually resolved escalation #{escalationId} at {locationName}.",
    defaultWebRedirectUrl: "/sla-logs",
    defaultAppRedirectScreen: "/cleaner-activities?locationId={locationId}&escalationId={escalationId}",
    defaultRoleAppRedirects: {},
  },
  // Penalties & Disputes (Bifurcated)
  {
    key: "sla_penalty",
    group: "events",
    label: "Penalty Bills & Compliance",
    description: "Contract compliance warnings and monthly penalty bills issued",
    defaultEnabled: true,
    defaultTargetRoles: ["cleaner", "supervisor", "admin"],
    defaultWebRedirectUrl: "/sla-penalty?companyId={companyId}",
    defaultAppRedirectScreen: "/penalties?penaltyId={penaltyId}",
  },
  {
    key: "dispute_raised",
    group: "events",
    label: "Dispute Raised",
    description: "Alert when a Facility Admin or Cleaner raises a billing/penalty dispute",
    defaultEnabled: true,
    defaultTargetRoles: ["admin", "super_admin", "facility_admin"],
    defaultWebRedirectUrl: "/sla-billing?companyId={companyId}",
    defaultAppRedirectScreen: "/disputes?billId={billId}",
  },
  {
    key: "dispute_resolved",
    group: "events",
    label: "Dispute Resolved",
    description: "Alert when an Admin or Super Admin resolves (waives/upholds) a dispute",
    defaultEnabled: true,
    defaultTargetRoles: ["cleaner", "admin", "facility_admin"],
    defaultWebRedirectUrl: "/sla-billing?companyId={companyId}",
    defaultAppRedirectScreen: "/disputes?billId={billId}",
  },
  // IoT Sensor-Based Notifications
  {
    key: "iot_odor_alert",
    group: "iot",
    label: "Odor Sensor Alerts (NH3 / H2S)",
    description: "High ammonia or H2S gas levels detected in a washroom",
    defaultEnabled: true,
    defaultTargetRoles: ["supervisor", "admin"],
    defaultWebRedirectUrl: "/iot-devices",
    defaultAppRedirectScreen: "/iot-alerts?locationId={locationId}",
  },
  {
    key: "iot_pir_auto_task",
    group: "iot",
    label: "PIR Footfall Auto-Cleaning",
    description: "High visitor traffic detected and automated cleaning task assigned",
    defaultEnabled: true,
    defaultTargetRoles: ["cleaner", "supervisor"],
    defaultWebRedirectUrl: "/iot-devices",
    defaultAppRedirectScreen: "/iot-alerts?locationId={locationId}",
  },
  {
    key: "iot_water_low",
    group: "iot",
    label: "Water Level Alerts",
    description: "Low or empty water tank alerts from washroom sensors",
    defaultEnabled: true,
    defaultTargetRoles: ["supervisor", "admin"],
    defaultWebRedirectUrl: "/iot-devices",
    defaultAppRedirectScreen: "/iot-alerts?locationId={locationId}",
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

export function getDefaultRuleConfigs() {
  const out = {};
  for (const item of NOTIFICATION_CATALOG) {
    out[item.key] = {
      enabled: item.defaultEnabled,
      target_roles: [...(item.defaultTargetRoles || ["admin"])],
      channels: { push: true, in_app: true },
      title_template: item.defaultTitleTemplate || item.label || "Notification",
      body_template: item.defaultBodyTemplate || item.description || "",
      web_redirect_url: item.defaultWebRedirectUrl || "/clientDashboard/{companyId}",
      app_redirect_screen: item.defaultAppRedirectScreen || "/notifications",
      role_app_redirects: { ...(item.defaultRoleAppRedirects || {}) },
      role_web_redirects: { ...(item.defaultRoleWebRedirects || {}) },
    };
  }
  return out;
}

export function resolveNotificationText(template, context = {}) {
  if (!template) return "";
  let text = String(template);
  const replacements = {
    companyId: context.companyId ?? context.company_id ?? "",
    companyName: context.companyName ?? context.company_name ?? "",
    locationId: context.locationId ?? context.location_id ?? "",
    locationName: context.locationName ?? context.location_name ?? "Washroom",
    reviewId: context.reviewId ?? context.review_id ?? context.activityId ?? "",
    escalationId: context.escalationId ?? context.escalation_id ?? "",
    requestId: context.requestId ?? context.request_id ?? "",
    penaltyId: context.penaltyId ?? context.penalty_id ?? "",
    penaltyNumber: context.penaltyNumber ?? context.penalty_number ?? "",
    billId: context.billId ?? context.bill_id ?? "",
    cleanerName: context.cleanerName ?? context.cleaner_name ?? "Cleaner",
    actorName: context.actorName ?? context.actor_name ?? "Supervisor",
    score: context.score ?? "",
    threshold: context.threshold ?? "",
    attemptNo: context.attemptNo ?? context.attempt_no ?? "1",
    level: context.level ?? "1",
    issueType: context.issueType ?? context.issue_type ?? "Cleaning",
    amount: context.amount ?? "",
  };

  for (const [key, val] of Object.entries(replacements)) {
    text = text.replaceAll(`{${key}}`, val !== null && val !== undefined ? String(val) : "");
  }
  return text;
}

export function resolveNotificationUrl(template, context = {}) {
  if (!template) return "/";
  let url = String(template).trim();
  const replacements = {
    companyId: context.companyId ?? context.company_id ?? "",
    locationId: context.locationId ?? context.location_id ?? "",
    reviewId: context.reviewId ?? context.review_id ?? context.activityId ?? "",
    activityId: context.activityId ?? context.reviewId ?? context.review_id ?? "",
    escalationId: context.escalationId ?? context.escalation_id ?? "",
    requestId: context.requestId ?? context.request_id ?? "",
    billId: context.billId ?? context.bill_id ?? "",
    penaltyId: context.penaltyId ?? context.penalty_id ?? "",
  };

  for (const [key, val] of Object.entries(replacements)) {
    url = url.replaceAll(`{${key}}`, val !== null && val !== undefined ? String(val) : "");
  }

  // Clean up empty query params or trailing slashes left by missing optional IDs
  url = url.replace(/([?&])[a-zA-Z0-9_]+=(?=&|$)/g, "$1").replace(/[?&]+$/, "").replace(/\?&/, "?");
  url = url.replace(/\/+$/, "") || "/";
  return url;
}

function mergeRuleConfigs(savedCategories = {}, savedRules = {}) {
  const defaults = getDefaultRuleConfigs();
  const merged = {};
  for (const item of NOTIFICATION_CATALOG) {
    const def = defaults[item.key];
    const savedRule =
      savedRules && typeof savedRules[item.key] === "object" && savedRules[item.key]
        ? savedRules[item.key]
        : {};
    const enabled =
      savedRule.enabled !== undefined
        ? Boolean(savedRule.enabled)
        : item.key in savedCategories
        ? Boolean(savedCategories[item.key])
        : def.enabled;
    const roles = Array.isArray(savedRule.target_roles)
      ? savedRule.target_roles.filter((r) => AVAILABLE_TARGET_ROLES.includes(r))
      : def.target_roles;
    merged[item.key] = {
      enabled,
      target_roles: roles,
      channels: {
        push: savedRule.channels?.push !== undefined ? Boolean(savedRule.channels.push) : true,
        in_app: savedRule.channels?.in_app !== undefined ? Boolean(savedRule.channels.in_app) : true,
      },
      title_template:
        typeof savedRule.title_template === "string" && savedRule.title_template.trim()
          ? savedRule.title_template.trim()
          : def.title_template,
      body_template:
        typeof savedRule.body_template === "string" && savedRule.body_template.trim()
          ? savedRule.body_template.trim()
          : def.body_template,
      web_redirect_url:
        typeof savedRule.web_redirect_url === "string" && savedRule.web_redirect_url.trim()
          ? savedRule.web_redirect_url.trim()
          : def.web_redirect_url,
      app_redirect_screen:
        typeof savedRule.app_redirect_screen === "string" && savedRule.app_redirect_screen.trim()
          ? savedRule.app_redirect_screen.trim()
          : def.app_redirect_screen,
      role_app_redirects: {
        ...def.role_app_redirects,
        ...(savedRule.role_app_redirects && typeof savedRule.role_app_redirects === "object"
          ? Object.fromEntries(
              Object.entries(savedRule.role_app_redirects)
                .filter(([r, v]) => AVAILABLE_TARGET_ROLES.includes(r) && typeof v === "string" && v.trim())
                .map(([r, v]) => [r, v.trim()]),
            )
          : {}),
      },
      role_web_redirects: {
        ...def.role_web_redirects,
        ...(savedRule.role_web_redirects && typeof savedRule.role_web_redirects === "object"
          ? Object.fromEntries(
              Object.entries(savedRule.role_web_redirects)
                .filter(([r, v]) => AVAILABLE_TARGET_ROLES.includes(r) && typeof v === "string" && v.trim())
                .map(([r, v]) => [r, v.trim()]),
            )
          : {}),
      },
    };
  }
  return merged;
}

export async function getCompanyNotificationPreferences(companyId) {
  const defaults = getDefaultCompanyCategories();
  if (!prisma.company_notification_preferences) {
    const defaultRules = getDefaultRuleConfigs();
    return {
      company_id: String(companyId),
      enabled_categories: defaults,
      rule_configs: defaultRules,
      available_roles: AVAILABLE_TARGET_ROLES,
      catalog: NOTIFICATION_CATALOG.map((item) => ({
        ...item,
        company_enabled: Boolean(defaults[item.key] !== false),
        ...defaultRules[item.key],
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
  const savedRules =
    row?.rule_configs && typeof row.rule_configs === "object"
      ? row.rule_configs
      : {};
  const enabledCategories = { ...defaults, ...saved };
  const ruleConfigs = mergeRuleConfigs(enabledCategories, savedRules);

  return {
    company_id: companyBigInt.toString(),
    enabled_categories: enabledCategories,
    rule_configs: ruleConfigs,
    available_roles: AVAILABLE_TARGET_ROLES,
    catalog: NOTIFICATION_CATALOG.map((item) => ({
      ...item,
      company_enabled: Boolean(enabledCategories[item.key] !== false),
      ...ruleConfigs[item.key],
    })),
    updated_at: row?.updated_at ? row.updated_at.toISOString() : null,
  };
}

export async function getCompanyNotificationRule(companyId, eventKey, context = {}) {
  const prefs = await getCompanyNotificationPreferences(companyId);
  const rule = prefs.rule_configs?.[eventKey];
  if (!rule) {
    return {
      event: eventKey,
      enabled: false,
      target_roles: [],
      channels: { push: false, in_app: false },
      web_redirect_url: resolveNotificationUrl("/clientDashboard/{companyId}", { companyId, ...context }),
      app_redirect_screen: "/notifications",
    };
  }
  const resolvedRoleAppRedirects = {};
  for (const [rKey, tmpl] of Object.entries(rule.role_app_redirects || {})) {
    resolvedRoleAppRedirects[rKey] = resolveNotificationUrl(tmpl, { companyId, ...context });
  }
  const resolvedRoleWebRedirects = {};
  for (const [rKey, tmpl] of Object.entries(rule.role_web_redirects || {})) {
    resolvedRoleWebRedirects[rKey] = resolveNotificationUrl(tmpl, { companyId, ...context });
  }
  const defaultWeb = resolveNotificationUrl(rule.web_redirect_url, { companyId, ...context });
  const defaultApp = resolveNotificationUrl(rule.app_redirect_screen, { companyId, ...context });

  return {
    event: eventKey,
    enabled: Boolean(rule.enabled),
    target_roles: rule.target_roles,
    channels: rule.channels,
    title: resolveNotificationText(rule.title_template, { companyId, ...context }),
    body: resolveNotificationText(rule.body_template, { companyId, ...context }),
    title_template: rule.title_template,
    body_template: rule.body_template,
    web_redirect_url: defaultWeb,
    app_redirect_screen: defaultApp,
    role_app_redirects: resolvedRoleAppRedirects,
    role_web_redirects: resolvedRoleWebRedirects,
    web_redirect_template: rule.web_redirect_url,
    app_redirect_template: rule.app_redirect_screen,
    getRoleAppRedirect: (roleKey) => resolvedRoleAppRedirects[roleKey] || defaultApp,
    getRoleWebRedirect: (roleKey) => resolvedRoleWebRedirects[roleKey] || defaultWeb,
  };
}

export async function updateCompanyNotificationPreferences({
  companyId,
  enabledCategories,
  ruleConfigs,
  updatedBy = null,
}) {
  const companyBigInt = BigInt(companyId);
  const existing = await getCompanyNotificationPreferences(companyId);
  const sanitized = { ...existing.enabled_categories };

  if (enabledCategories && typeof enabledCategories === "object") {
    for (const item of NOTIFICATION_CATALOG) {
      if (item.key in enabledCategories) {
        sanitized[item.key] = Boolean(enabledCategories[item.key]);
      }
    }
  }

  const nextRules = mergeRuleConfigs(sanitized, {
    ...existing.rule_configs,
    ...(ruleConfigs && typeof ruleConfigs === "object" ? ruleConfigs : {}),
  });

  // Keep enabled_categories and rule_configs[key].enabled in sync
  for (const item of NOTIFICATION_CATALOG) {
    if (ruleConfigs && typeof ruleConfigs[item.key] === "object" && "enabled" in ruleConfigs[item.key]) {
      sanitized[item.key] = Boolean(ruleConfigs[item.key].enabled);
      nextRules[item.key].enabled = sanitized[item.key];
    } else {
      nextRules[item.key].enabled = Boolean(sanitized[item.key]);
    }
  }

  await prisma.company_notification_preferences.upsert({
    where: { company_id: companyBigInt },
    update: {
      enabled_categories: sanitized,
      rule_configs: nextRules,
      updated_by: updatedBy ? BigInt(updatedBy) : null,
    },
    create: {
      company_id: companyBigInt,
      enabled_categories: sanitized,
      rule_configs: nextRules,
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
