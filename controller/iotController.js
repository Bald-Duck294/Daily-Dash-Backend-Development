import prisma from "../config/prismaClient.mjs";
import {
  registerDevice,
  listDevices,
  getDeviceById,
  assignDeviceToLocation,
  updateSensorThresholds,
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
      location_id,
      section_key,
      sensors,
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
      locationId: location_id,
      sectionKey: section_key,
      sensors,
      assignedBy: req.user?.id || null,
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
    const companyId = req.query.companyId || req.query.company_id || req.user?.company_id;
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
