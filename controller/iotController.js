import crypto from "node:crypto";
import prisma from "../config/prismaClient.mjs";
import {
  registerDevice,
  listDevices,
  getDeviceById,
  assignDeviceToLocation,
  updateSensorThresholds,
  updateDevice,
  deleteDevice,
  addDeviceSensor,
  deleteDeviceSensor,
} from "../services/iotDeviceService.js";
import {
  ingestDeviceTelemetry,
  querySensorReadings,
} from "../services/iotTelemetryService.js";
import { getLocationOdorDashboard } from "../services/iotV2Service.js";

// ==========================================
// POST: Save Sensor Data
// ==========================================
export const saveSensorData = async (req, res) => {
  try {
    const { device_id, nh3_value, status, fan_status, wifi_rssi } = req.body;

    if (!device_id || nh3_value === undefined || !status || !fan_status) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields",
      });
    }

    // Prepare data object
    const dataToSave = {
      device_id,
      nh3_value,
      status,
      fan_status,
    };

    // NOTE: Only add wifi_rssi if it actually exists in your Prisma schema!
    // If you added `wifi_rssi Int?` to your schema, uncomment the line below:
    // dataToSave.wifi_rssi = wifi_rssi;

    const result = await prisma.odor_readings.create({
      data: dataToSave,
    });

    // Dual-write to central iot_sensor_readings if device is registered in iot_devices
    ingestDeviceTelemetry(req.body).catch(() => {});

    return res.status(201).json({
      success: true,
      message: "Reading stored successfully",
      data: result,
    });
  } catch (error) {
    console.error("Error saving sensor data:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==========================================
// GET: Fetch All Sensor Data (Limit 100)
// ==========================================
export const getSensorData = async (req, res) => {
  try {
    const result = await prisma.odor_readings.findMany({
      orderBy: { created_at: "desc" },
      take: 100, // Replaces LIMIT 100
    });

    return res.json({
      success: true,
      count: result.length,
      data: result,
    });
  } catch (error) {
    console.error("Error fetching sensor data:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==========================================
// GET: Fetch Latest Reading
// ==========================================
export const getLatestReading = async (req, res) => {
  try {
    const result = await prisma.odor_readings.findFirst({
      orderBy: { created_at: "desc" },
    });

    return res.json({
      success: true,
      data: result || null,
    });
  } catch (error) {
    console.error("Error fetching latest reading:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==========================================
// GET: Fetch Data by Specific Device ID
// ==========================================
export const getDeviceData = async (req, res) => {
  try {
    const { deviceId } = req.params;

    const result = await prisma.odor_readings.findMany({
      where: { device_id: deviceId },
      orderBy: { created_at: "desc" },
      take: 50, // Added a sensible limit
    });

    return res.json({
      success: true,
      count: result.length,
      data: result,
    });
  } catch (error) {
    console.error(
      `Error fetching data for device ${req.params.deviceId}:`,
      error,
    );
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==========================================
// GET: Test API
// ==========================================
export const testIot = async (req, res) => {
  res.json({
    success: true,
    message: "IoT API is working!",
  });
};

// ==========================================
// V2 MULTI-SENSOR DEVICE & TELEMETRY HANDLERS
// ==========================================
export const registerDeviceHandler = async (req, res) => {
  try {
    const companyId = req.body.company_id || req.query.companyId || req.user?.company_id;
    const {
      device_code,
      name,
      hardware_type,
      firmware_version,
      mac_address,
      status,
      claimable,
      location_id,
      section_key,
      sensors,
      generate_bot_key,
    } = req.body;

    if (!companyId || !device_code) {
      return res.status(400).json({
        success: false,
        message: "company_id and device_code are required",
      });
    }

    const device = await registerDevice({
      companyId,
      deviceCode: device_code,
      name,
      hardwareType: hardware_type,
      firmwareVersion: firmware_version,
      macAddress: mac_address,
      status,
      claimable: Boolean(claimable),
      locationId: location_id,
      sectionKey: section_key,
      sensors,
      assignedBy: req.user?.id || null,
      generateBotKey: Boolean(generate_bot_key),
    });

    return res.status(201).json({ success: true, data: device });
  } catch (error) {
    if (error?.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "A device with this device_code already exists",
      });
    }
    console.error("[IOT] registerDeviceHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const listDevicesHandler = async (req, res) => {
  try {
    const rawCompanyId = req.query.companyId || req.query.company_id;
    const companyId =
      rawCompanyId && rawCompanyId !== "all"
        ? rawCompanyId
        : req.user?.role_id === 1
          ? null
          : req.user?.company_id;
    const { status, locationId } = req.query;
    const devices = await listDevices({
      companyId,
      status: status || null,
      locationId: locationId || null,
    });
    return res.status(200).json({ success: true, data: devices });
  } catch (error) {
    console.error("[IOT] listDevicesHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const updateDeviceHandler = async (req, res) => {
  try {
    const {
      name,
      device_code,
      company_id,
      hardware_type,
      firmware_version,
      mac_address,
      status,
      claimable,
    } = req.body || {};

    const updated = await updateDevice({
      deviceId: req.params.id,
      name,
      deviceCode: device_code,
      companyId: company_id,
      hardwareType: hardware_type,
      firmwareVersion: firmware_version,
      macAddress: mac_address,
      status,
      claimable,
    });

    return res.status(200).json({ success: true, data: updated });
  } catch (error) {
    if (error?.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "A device with this device_code already exists",
      });
    }
    console.error("[IOT] updateDeviceHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteDeviceHandler = async (req, res) => {
  try {
    const deleted = await deleteDevice(req.params.id);
    return res.status(200).json({ success: true, data: deleted });
  } catch (error) {
    console.error("[IOT] deleteDeviceHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const addDeviceSensorHandler = async (req, res) => {
  try {
    const {
      category,
      sensor_code,
      label,
      unit,
      warning_threshold,
      critical_threshold,
      config,
    } = req.body || {};

    if (!sensor_code) {
      return res.status(400).json({ success: false, message: "sensor_code is required" });
    }

    const created = await addDeviceSensor({
      deviceId: req.params.id,
      category,
      sensorCode: sensor_code,
      label,
      unit,
      warningThreshold: warning_threshold,
      criticalThreshold: critical_threshold,
      config,
    });

    return res.status(201).json({ success: true, data: created });
  } catch (error) {
    if (error?.code === "P2002") {
      return res.status(409).json({
        success: false,
        message: "This sensor_code already exists on the device",
      });
    }
    console.error("[IOT] addDeviceSensorHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteDeviceSensorHandler = async (req, res) => {
  try {
    const deleted = await deleteDeviceSensor(req.params.sensorId);
    return res.status(200).json({ success: true, data: deleted });
  } catch (error) {
    console.error("[IOT] deleteDeviceSensorHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getDeviceHandler = async (req, res) => {
  try {
    const companyId = req.query.companyId || req.query.company_id || null;
    const device = await getDeviceById(req.params.id, companyId);
    if (!device) {
      return res.status(404).json({ success: false, message: "Device not found" });
    }
    return res.status(200).json({ success: true, data: device });
  } catch (error) {
    console.error("[IOT] getDeviceHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const assignDeviceHandler = async (req, res) => {
  try {
    const companyId = req.body.company_id || req.query.companyId || req.user?.company_id;
    const { location_id, section_key } = req.body;

    if (!companyId) {
      return res.status(400).json({ success: false, message: "company_id is required" });
    }

    const updated = await assignDeviceToLocation({
      deviceId: req.params.id,
      companyId,
      locationId: location_id || null,
      sectionKey: section_key || null,
      assignedBy: req.user?.id || null,
    });

    return res.status(200).json({ success: true, data: updated });
  } catch (error) {
    console.error("[IOT] assignDeviceHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const updateSensorThresholdsHandler = async (req, res) => {
  try {
    const { warning_threshold, critical_threshold, is_active, config } = req.body;
    const updated = await updateSensorThresholds({
      sensorId: req.params.sensorId,
      warningThreshold: warning_threshold,
      criticalThreshold: critical_threshold,
      isActive: is_active,
      config,
    });
    return res.status(200).json({ success: true, data: updated });
  } catch (error) {
    console.error("[IOT] updateSensorThresholdsHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const ingestReadingsHandler = async (req, res) => {
  try {
    const result = await ingestDeviceTelemetry(req.body);
    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    const status = error.statusCode || 500;
    console.error("[IOT] ingestReadingsHandler error:", error.message);
    return res.status(status).json({ success: false, message: error.message });
  }
};

export const ingestV2ReadingsAndNotifyHandler = async (req, res) => {
  try {
    const payload = req.body || {};
    const result = await ingestDeviceTelemetry(payload);

    const nh3Val = Number(payload.nh3_raw ?? payload.nh3_value ?? 0);
    const h2sVal = Number(payload.h2s_raw ?? 0);
    const thresholdCrossed = nh3Val >= 1200 || h2sVal >= 1200;

    const isAlarm = Boolean(payload.nh3_alarm || payload.h2s_alarm);
    const isWarning = Boolean(
      payload.nh3_warning || payload.h2s_warning || thresholdCrossed
    );
    const statusStr = isAlarm ? "ALARM" : isWarning ? "WARNING" : "NORMAL";
    const airStatusStr = isAlarm ? "Poor" : isWarning ? "Moderate" : "Good";
    const fanRunning = Boolean(payload.fan_running);

    // Dual-write to odor_readings so WashroomIotDashboardV2 (/api/iot/location/:locationId/dashboard) stays live
    await prisma.odor_readings.create({
      data: {
        device_id: String(payload.device_id || payload.device_code || result.device_code),
        nh3_value: Number.isNaN(nh3Val) ? null : Math.round(nh3Val),
        status: payload.status || statusStr,
        fan_status: payload.fan_status || (fanRunning ? "ON" : "OFF"),
        air_status: payload.air_status || airStatusStr,
        wifi_rssi:
          payload.wifi_rssi !== undefined && payload.wifi_rssi !== null
            ? Number(payload.wifi_rssi)
            : null,
        fan_running: fanRunning,
        h2s_alarm: Boolean(payload.h2s_alarm),
        h2s_raw: payload.h2s_raw !== undefined ? Number(payload.h2s_raw) : null,
        h2s_warning: Boolean(payload.h2s_warning),
        humidity:
          payload.humidity !== undefined && payload.humidity !== null
            ? Number(payload.humidity)
            : null,
        nh3_alarm: Boolean(payload.nh3_alarm),
        nh3_raw: payload.nh3_raw !== undefined ? Number(payload.nh3_raw) : null,
        nh3_warning: Boolean(payload.nh3_warning),
        pir_detected: Boolean(payload.pir_detected),
        temperature:
          payload.temperature !== undefined && payload.temperature !== null
            ? Number(payload.temperature)
            : null,
      },
    });

    return res.status(201).json({
      success: true,
      message: "IoT readings saved to database",
      data: {
        ...result,
        threshold_crossed: thresholdCrossed,
      },
    });
  } catch (error) {
    const status = error.statusCode || 500;
    console.error("[IOT] ingestV2ReadingsAndNotifyHandler error:", error.message);
    return res.status(status).json({ success: false, message: error.message });
  }
};

export const getDeviceConfigByCodeHandler = async (req, res) => {
  try {
    const deviceCode = String(req.params.deviceCode || "").trim();
    if (!deviceCode) {
      return res.status(400).json({ success: false, message: "deviceCode is required" });
    }

    const device = await prisma.iot_devices.findUnique({
      where: { device_code: deviceCode },
      include: {
        assignments: {
          where: { is_active: true },
          include: { location: { select: { id: true, name: true } } },
          take: 1,
        },
        sensors: {
          where: { is_active: true, sensor_code: { in: ["mq137_nh3", "mq136_h2s"] } },
        },
      },
    });

    if (!device || device.deleted_at) {
      return res.status(404).json({ success: false, message: `Device '${deviceCode}' not found` });
    }

    const activeAssign = device.assignments?.[0] || null;
    const nh3Sensor = device.sensors.find((s) => s.sensor_code === "mq137_nh3");
    const h2sSensor = device.sensors.find((s) => s.sensor_code === "mq136_h2s");

    return res.status(200).json({
      success: true,
      data: {
        device_code: device.device_code,
        company_id: device.company_id.toString(),
        location_id: activeAssign?.location_id?.toString() || null,
        location_name: activeAssign?.location?.name || null,
        nh3_warning_threshold: nh3Sensor?.warning_threshold ?? 1200,
        nh3_critical_threshold: nh3Sensor?.critical_threshold ?? 2500,
        h2s_warning_threshold: h2sSensor?.warning_threshold ?? 1200,
        h2s_critical_threshold: h2sSensor?.critical_threshold ?? 2500,
      },
    });
  } catch (error) {
    console.error("[IOT] getDeviceConfigByCodeHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const generateDeviceBotKey = async (req, res) => {
  try {
    const deviceId = BigInt(req.params.id);
    const rawKey = crypto.randomBytes(32).toString("hex");
    const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");

    const updated = await prisma.iot_devices.update({
      where: { id: deviceId },
      data: {
        api_key_hash: keyHash,
        claimable: false,
      },
      select: {
        id: true,
        device_code: true,
        company_id: true,
      },
    });

    return res.json({
      success: true,
      message: "Bot key generated. Save this key now; it will not be shown again.",
      data: {
        id: updated.id.toString(),
        device_code: updated.device_code,
        company_id: updated.company_id.toString(),
        bot_key: rawKey,
      },
    });
  } catch (error) {
    console.error("Error generating bot key:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Device-only: Remote one-time claim for devices deployed in other cities.
 * Route: POST /api/iot/devices/claim (public, protected by BOT_PROVISION_SECRET)
 */
export const claimDeviceBotKey = async (req, res) => {
  try {
    const { device_code, mac_address, provision_secret, firmware_version } =
      req.body ?? {};

    const expectedSecret = process.env.BOT_PROVISION_SECRET;
    if (!expectedSecret || provision_secret !== expectedSecret) {
      return res.status(401).json({
        success: false,
        message: "Invalid provision secret",
      });
    }

    if (!device_code && !mac_address) {
      return res.status(400).json({
        success: false,
        message: "device_code or mac_address is required",
      });
    }

    const device = await prisma.iot_devices.findFirst({
      where: {
        ...(device_code ? { device_code } : { mac_address }),
        claimable: true,
        status: "active",
        deleted_at: null,
      },
      select: {
        id: true,
        device_code: true,
        company_id: true,
      },
    });

    if (!device) {
      return res.status(403).json({
        success: false,
        message: "Device not found or not marked claimable",
      });
    }

    const rawKey = crypto.randomBytes(32).toString("hex");
    const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");

    await prisma.iot_devices.update({
      where: { id: device.id },
      data: {
        api_key_hash: keyHash,
        claimable: false,
        mac_address: mac_address || undefined,
        firmware_version: firmware_version || undefined,
        last_seen_at: new Date(),
      },
    });

    return res.json({
      success: true,
      data: {
        device_code: device.device_code,
        company_id: device.company_id.toString(),
        bot_key: rawKey,
      },
    });
  } catch (error) {
    console.error("Error claiming device bot key:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const tempReassignDeviceHandler = async (req, res) => {
  try {
    const {
      device_code,
      location_id,
      warning_threshold,
      nh3_warning_threshold,
      nh3_critical_threshold,
      h2s_warning_threshold,
      h2s_critical_threshold,
    } = req.body || {};
    const cleanCode = String(device_code || "TOILET_MONITOR_01").trim();

    if (!location_id || !/^\d+$/.test(String(location_id))) {
      return res.status(400).json({ success: false, message: "Valid numeric location_id is required" });
    }

    const locBigInt = BigInt(location_id);
    const location = await prisma.locations.findUnique({
      where: { id: locBigInt },
      select: { id: true, name: true, company_id: true },
    });

    if (!location) {
      return res.status(404).json({ success: false, message: `Location ${location_id} not found` });
    }

    const device = await prisma.iot_devices.findUnique({
      where: { device_code: cleanCode },
    });

    if (!device || device.deleted_at) {
      return res.status(404).json({ success: false, message: `Device '${cleanCode}' not found` });
    }

    const targetCompanyId = location.company_id;
    const resolvedNh3Warn = nh3_warning_threshold ?? warning_threshold;
    const resolvedH2sWarn = h2s_warning_threshold ?? warning_threshold;

    await prisma.$transaction(async (tx) => {
      await tx.iot_devices.update({
        where: { id: device.id },
        data: { company_id: targetCompanyId },
      });

      await tx.iot_device_assignments.updateMany({
        where: { device_id: device.id, is_active: true },
        data: { is_active: false, unassigned_at: new Date() },
      });

      await tx.iot_device_assignments.create({
        data: {
          company_id: targetCompanyId,
          device_id: device.id,
          location_id: location.id,
          is_active: true,
          assigned_by: req.user?.id ? BigInt(req.user.id) : null,
        },
      });

      if (resolvedNh3Warn !== undefined || nh3_critical_threshold !== undefined) {
        await tx.iot_device_sensors.updateMany({
          where: { device_id: device.id, sensor_code: "mq137_nh3" },
          data: {
            ...(resolvedNh3Warn !== undefined && !Number.isNaN(Number(resolvedNh3Warn))
              ? { warning_threshold: Number(resolvedNh3Warn) }
              : {}),
            ...(nh3_critical_threshold !== undefined && !Number.isNaN(Number(nh3_critical_threshold))
              ? { critical_threshold: Number(nh3_critical_threshold) }
              : {}),
          },
        });
      }

      if (resolvedH2sWarn !== undefined || h2s_critical_threshold !== undefined) {
        await tx.iot_device_sensors.updateMany({
          where: { device_id: device.id, sensor_code: "mq136_h2s" },
          data: {
            ...(resolvedH2sWarn !== undefined && !Number.isNaN(Number(resolvedH2sWarn))
              ? { warning_threshold: Number(resolvedH2sWarn) }
              : {}),
            ...(h2s_critical_threshold !== undefined && !Number.isNaN(Number(h2s_critical_threshold))
              ? { critical_threshold: Number(h2s_critical_threshold) }
              : {}),
          },
        });
      }
    });

    return res.status(200).json({
      success: true,
      message: `Device ${cleanCode} reassigned to ${location.name} (#${location.id})`,
      data: {
        device_code: cleanCode,
        location_id: location.id.toString(),
        location_name: location.name,
        company_id: targetCompanyId.toString(),
      },
    });
  } catch (error) {
    console.error("[IOT] tempReassignDeviceHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const queryReadingsHandler = async (req, res) => {
  try {
    const companyId = req.query.companyId || req.query.company_id || req.user?.company_id;
    const { locationId, deviceId, category, limit } = req.query;
    const rows = await querySensorReadings({
      companyId,
      locationId: locationId || null,
      deviceId: deviceId || null,
      category: category || null,
      limit: limit || 100,
    });
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    console.error("[IOT] queryReadingsHandler error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// ==========================================
// PUBLIC: Get Average Washroom Score by Location ID (for LED Matrix / IoT Display)
// ==========================================
export const getPublicWashroomScore = async (req, res) => {
  try {
    const { locationId } = req.params;
    if (!locationId || !/^\d+$/.test(String(locationId))) {
      return res.status(400).json({
        success: false,
        message: "Valid numeric locationId is required",
      });
    }

    const locBigInt = BigInt(locationId);
    const location = await prisma.locations.findFirst({
      where: { id: locBigInt, deleted_at: null },
      select: {
        id: true,
        name: true,
        average_cleaning_score: true,
        current_cleaning_score: true,
      },
    });

    if (!location) {
      return res.status(404).json({
        success: false,
        message: "Washroom not found",
      });
    }

    const latestCompletedReview = await prisma.cleaner_review.findFirst({
      where: {
        location_id: locBigInt,
        status: "completed",
        score: { not: null },
      },
      orderBy: { created_at: "desc" },
      select: { score: true },
    });

    const currentScoreRaw =
      latestCompletedReview?.score ??
      location.current_cleaning_score ??
      location.average_cleaning_score ??
      0;

    const currentScore = Number(Number(currentScoreRaw || 0).toFixed(1));
    const overallAvgScore = Number(
      Number(location.average_cleaning_score ?? currentScore ?? 0).toFixed(1),
    );
    const roundedScore = Math.max(0, Math.min(10, Math.round(currentScore)));

    return res.status(200).json({
      success: true,
      location_id: location.id.toString(),
      name: location.name,
      average_score: currentScore,
      current_cleaning_score: currentScore,
      overall_average_score: overallAvgScore,
      rounded_score: roundedScore,
    });
  } catch (error) {
    console.error("[IOT] getPublicWashroomScore error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// ==========================================
// GET: V2 Location IoT Dashboard (odor_readings by locationId + companyId)
// ==========================================
export const getLocationIotDashboardHandler = async (req, res) => {
  try {
    const { locationId } = req.params;
    const companyId = req.query.companyId || req.user?.company_id;
    const limit = req.query.limit || 50;

    if (!companyId || !locationId) {
      return res.status(400).json({
        success: false,
        message: "companyId and locationId are required",
      });
    }

    const data = await getLocationOdorDashboard({
      companyId,
      locationId,
      limit,
    });

    if (!data.found) {
      return res.status(404).json({
        success: false,
        message: "Washroom location not found for this company",
      });
    }

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("[IOT] getLocationIotDashboardHandler error:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
