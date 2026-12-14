import prisma from "../config/prismaClient.mjs";
import { serializeIot } from "./iotDeviceService.js";
import { evaluateAndTriggerSensorAlerts } from "./iotAlertService.js";

function computeSeverity(sensor, value) {
  if (!sensor || value === null || value === undefined || Number.isNaN(Number(value))) {
    return "normal";
  }
  const num = Number(value);
  const direction = sensor.config?.direction === "below" ? "below" : "above";
  const warn = sensor.warning_threshold;
  const crit = sensor.critical_threshold;

  if (direction === "below") {
    if (crit !== null && crit !== undefined && num <= Number(crit)) return "critical";
    if (warn !== null && warn !== undefined && num <= Number(warn)) return "warning";
    return "normal";
  }

  if (crit !== null && crit !== undefined && num >= Number(crit)) return "critical";
  if (warn !== null && warn !== undefined && num >= Number(warn)) return "warning";
  return "normal";
}

function normalizeIncomingMetrics(payload) {
  if (Array.isArray(payload.readings) && payload.readings.length > 0) {
    return payload.readings.map((r) => ({
      category: String(r.category || "odor"),
      sensor_code: String(r.sensor_code || r.metric_key),
      metric_key: String(r.metric_key || r.sensor_code),
      value: Number(r.value),
      unit: r.unit || null,
    }));
  }

  const metrics = [];
  if (payload.nh3_raw !== undefined || payload.nh3_value !== undefined) {
    metrics.push({
      category: "odor",
      sensor_code: "mq137_nh3",
      metric_key: "nh3_raw",
      value: Number(payload.nh3_raw ?? payload.nh3_value),
      unit: "raw",
    });
  }
  if (payload.h2s_raw !== undefined) {
    metrics.push({
      category: "odor",
      sensor_code: "mq136_h2s",
      metric_key: "h2s_raw",
      value: Number(payload.h2s_raw),
      unit: "raw",
    });
  }
  if (payload.pir_count !== undefined) {
    metrics.push({
      category: "pir_footfall",
      sensor_code: "pir_1",
      metric_key: "pir_count",
      value: Number(payload.pir_count),
      unit: "count",
    });
  } else if (payload.pir_detected !== undefined) {
    metrics.push({
      category: "pir_footfall",
      sensor_code: "pir_1",
      metric_key: "pir_detected",
      value: payload.pir_detected ? 1 : 0,
      unit: "bool",
    });
  }
  if (payload.water_pct !== undefined || payload.water_level !== undefined) {
    metrics.push({
      category: "water_level",
      sensor_code: "water_1",
      metric_key: "water_pct",
      value: Number(payload.water_pct ?? payload.water_level),
      unit: "%",
    });
  }
  if (payload.temperature !== undefined && payload.temperature !== null) {
    metrics.push({
      category: "climate",
      sensor_code: "dht22_temp",
      metric_key: "temperature",
      value: Number(payload.temperature),
      unit: "C",
    });
  }
  if (payload.humidity !== undefined && payload.humidity !== null) {
    metrics.push({
      category: "climate",
      sensor_code: "dht22_humidity",
      metric_key: "humidity",
      value: Number(payload.humidity),
      unit: "%",
    });
  }
  return metrics.filter((m) => !Number.isNaN(m.value));
}

export async function ingestDeviceTelemetry(payload) {
  const deviceCode = String(payload.device_code || payload.device_id || "").trim();
  if (!deviceCode) {
    const err = new Error("device_code or device_id is required");
    err.statusCode = 400;
    throw err;
  }

  const device = await prisma.iot_devices.findUnique({
    where: { device_code: deviceCode },
    include: {
      sensors: { where: { is_active: true } },
      assignments: {
        where: { is_active: true },
        include: { location: { select: { id: true, name: true } } },
        take: 1,
      },
    },
  });

  if (!device || device.deleted_at) {
    const err = new Error(`Registered IoT device '${deviceCode}' not found`);
    err.statusCode = 404;
    throw err;
  }

  const assignment = device.assignments?.[0] || null;
  const sensorByCode = new Map(device.sensors.map((s) => [s.sensor_code, s]));
  const metrics = normalizeIncomingMetrics(payload);

  await prisma.iot_devices.update({
    where: { id: device.id },
    data: {
      last_seen_at: new Date(),
      status: "active",
      ...(payload.wifi_rssi !== undefined
        ? { wifi_rssi: Number(payload.wifi_rssi) }
        : {}),
    },
  });

  const rowsToCreate = metrics.map((m) => {
    const sensor = sensorByCode.get(m.sensor_code) || null;
    const severity = computeSeverity(sensor, m.value);
    return {
      sensor,
      row: {
        company_id: device.company_id,
        location_id: assignment?.location_id || null,
        device_id: device.id,
        sensor_id: sensor?.id || null,
        category: sensor?.category || m.category,
        metric_key: m.metric_key,
        value: m.value,
        unit: sensor?.unit || m.unit,
        severity,
        raw_payload: payload,
      },
    };
  });

  if (rowsToCreate.length > 0) {
    await prisma.iot_sensor_readings.createMany({
      data: rowsToCreate.map((r) => r.row),
    });
  }

  // Evaluate alerts asynchronously without blocking device response
  const alertsTriggered = [];
  for (const item of rowsToCreate) {
    if (item.sensor && (item.row.severity === "warning" || item.row.severity === "critical")) {
      const alertRes = await evaluateAndTriggerSensorAlerts({
        device,
        assignment,
        sensor: item.sensor,
        value: item.row.value,
        severity: item.row.severity,
      }).catch((err) => {
        console.warn("[IOT] Alert evaluation error:", err?.message || err);
        return null;
      });
      if (alertRes) alertsTriggered.push(alertRes);
    }
  }

  return {
    device_code: device.device_code,
    location_id: assignment?.location_id?.toString() || null,
    stored_count: rowsToCreate.length,
    alerts_evaluated: alertsTriggered.length,
  };
}

export async function querySensorReadings({
  companyId,
  locationId = null,
  deviceId = null,
  category = null,
  limit = 100,
}) {
  const rows = await prisma.iot_sensor_readings.findMany({
    where: {
      ...(companyId ? { company_id: BigInt(companyId) } : {}),
      ...(locationId ? { location_id: BigInt(locationId) } : {}),
      ...(deviceId ? { device_id: BigInt(deviceId) } : {}),
      ...(category ? { category } : {}),
    },
    include: {
      device: { select: { id: true, device_code: true, name: true } },
      sensor: { select: { id: true, sensor_code: true, label: true, unit: true } },
      location: { select: { id: true, name: true } },
    },
    orderBy: { recorded_at: "desc" },
    take: Math.min(500, Math.max(1, Number(limit) || 100)),
  });

  return serializeIot(rows);
}
