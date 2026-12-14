import prisma from "../config/prismaClient.mjs";
import { dispatchNotification } from "./notificationService.js";

/**
 * Evaluates a threshold breach on an IoT sensor, enforces per-sensor cooldown,
 * optionally auto-creates a cleaning_requests task (for PIR footfall),
 * and dispatches FCM push notifications to relevant washroom/company users.
 */
export async function evaluateAndTriggerSensorAlerts({
  device,
  assignment,
  sensor,
  value,
  severity,
}) {
  if (!sensor || (severity !== "warning" && severity !== "critical")) {
    return { notified: false, reason: "normal_severity" };
  }

  const config =
    sensor.config && typeof sensor.config === "object" ? sensor.config : {};
  const cooldownMinutes = Math.max(1, Number(config.cooldown_minutes ?? 15));
  const now = new Date();

  if (sensor.last_alert_at) {
    const elapsedMs = now.getTime() - new Date(sensor.last_alert_at).getTime();
    if (elapsedMs < cooldownMinutes * 60 * 1000) {
      return { notified: false, reason: "cooldown_active" };
    }
  }

  const locationId = assignment?.location_id || null;
  const locationName = assignment?.location?.name || device?.name || "Washroom";
  const companyId = device.company_id;

  // 1. Optional automated cleaning task for PIR high-footfall triggers
  let autoTaskCreated = false;
  if (
    sensor.category === "pir_footfall" &&
    config.auto_assign_task &&
    locationId
  ) {
    const thirtyMinAgo = new Date(now.getTime() - 30 * 60 * 1000);
    const recentReq = await prisma.cleaning_requests.findFirst({
      where: {
        company_id: companyId,
        location_id: locationId,
        status: { in: ["pending", "assigned"] },
        created_at: { gte: thirtyMinAgo },
      },
      select: { id: true },
    });

    if (!recentReq) {
      const assignedCleaner = await prisma.cleaner_assignments.findFirst({
        where: {
          company_id: companyId,
          location_id: locationId,
          deleted_at: null,
          role_id: 5,
        },
        select: { cleaner_user_id: true },
      });

      await prisma.cleaning_requests.create({
        data: {
          company_id: companyId,
          location_id: locationId,
          cleaner_id: assignedCleaner?.cleaner_user_id || null,
          status: assignedCleaner?.cleaner_user_id ? "assigned" : "pending",
          priority: severity === "critical" ? "high" : "medium",
          source: "iot_pir_sensor",
          notes: `Auto-created by PIR footfall sensor (${value} ${sensor.unit || "count"}) on ${device.device_code}`,
        },
      });
      autoTaskCreated = true;
    }
  }

  // 2. Gather target recipients (company admins/supervisors + assigned cleaners)
  const targetUserIds = new Set();

  const companyAdmins = await prisma.users.findMany({
    where: {
      company_id: companyId,
      role_id: { in: [2, 3] },
      deleted_at: null,
    },
    select: { id: true, fcm_token: true },
  });

  const targetUsersList = [...companyAdmins];
  companyAdmins.forEach((u) => targetUserIds.add(u.id.toString()));

  if (locationId) {
    const assignedCleaners = await prisma.cleaner_assignments.findMany({
      where: {
        company_id: companyId,
        location_id: locationId,
        deleted_at: null,
      },
      select: {
        cleaner_user: { select: { id: true, fcm_token: true } },
      },
    });
    for (const row of assignedCleaners) {
      if (row.cleaner_user && !targetUserIds.has(row.cleaner_user.id.toString())) {
        targetUserIds.add(row.cleaner_user.id.toString());
        targetUsersList.push(row.cleaner_user);
      }
    }
  }

  const categoryKey =
    sensor.category === "odor"
      ? "iot_odor_alert"
      : sensor.category === "water_level"
        ? "iot_water_low"
        : sensor.category === "pir_footfall"
          ? "iot_pir_auto_task"
          : "iot_odor_alert";

  const title =
    sensor.category === "odor"
      ? `Odor Alert - ${locationName}`
      : sensor.category === "water_level"
        ? `Low Water Alert - ${locationName}`
        : sensor.category === "pir_footfall"
          ? `High Traffic Alert - ${locationName}`
          : `IoT Sensor Alert - ${locationName}`;

  const body = `${sensor.label} reported ${value}${sensor.unit ? ` ${sensor.unit}` : ""} (${severity.toUpperCase()}) on ${device.device_code}.${autoTaskCreated ? " Cleaning task auto-assigned." : ""}`;

  await prisma.iot_device_sensors.update({
    where: { id: sensor.id },
    data: { last_alert_at: now },
  });

  const dispatchRes = await dispatchNotification({
    companyId,
    userIds: Array.from(targetUserIds),
    category: categoryKey,
    title,
    body,
    linkUrl: `/iot-devices?companyId=${companyId.toString()}`,
    metadata: {
      type: "IOT_SENSOR_ALERT",
      sensor_category: sensor.category,
      device_id: device.id.toString(),
      location_id: locationId ? locationId.toString() : "",
      severity,
    },
  });

  return {
    notified: dispatchRes.pushed > 0 || dispatchRes.persisted > 0,
    ...dispatchRes,
    autoTaskCreated,
  };
}
