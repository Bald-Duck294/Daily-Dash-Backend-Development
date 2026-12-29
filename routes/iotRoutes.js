import express from "express";
import { verifyToken } from "../middlewares/authMiddleware.js";
import {
  saveSensorData,
  getSensorData,
  getLatestReading,
  registerDeviceHandler,
  listDevicesHandler,
  getDeviceHandler,
  assignDeviceHandler,
  updateSensorThresholdsHandler,
  ingestReadingsHandler,
  ingestV2ReadingsAndNotifyHandler,
  getDeviceConfigByCodeHandler,
  tempReassignDeviceHandler,
  generateDeviceBotKey,
  queryReadingsHandler,
  getPublicWashroomScore,
  getLocationIotDashboardHandler,
} from "../controller/iotController.js";

const router = express.Router();

// Legacy V1 odor endpoints
router.get("/odor-reading", getSensorData);
router.get("/odor-reading/latest", getLatestReading);
router.post("/odor-reading", saveSensorData);

// Multi-sensor hardware ingestion (device / webhook)
router.post("/readings", ingestReadingsHandler);
router.post("/v2/readings", ingestV2ReadingsAndNotifyHandler);
router.get("/device-config/:deviceCode", getDeviceConfigByCodeHandler);

// Public washroom average score for LED matrix / IoT display (no auth)
router.get("/washroom-score/:locationId", getPublicWashroomScore);

// Dashboard Device, Sensor & Telemetry endpoints
router.get("/devices", verifyToken, listDevicesHandler);
router.post("/devices", verifyToken, registerDeviceHandler);
router.get("/devices/:id", verifyToken, getDeviceHandler);
router.post("/devices/:id/assign", verifyToken, assignDeviceHandler);
router.post("/devices/:id/bot-key", verifyToken, generateDeviceBotKey);
router.put("/temp-reassign", verifyToken, tempReassignDeviceHandler);
router.put("/sensors/:sensorId/thresholds", verifyToken, updateSensorThresholdsHandler);
router.get("/readings", verifyToken, queryReadingsHandler);
router.get("/location/:locationId/dashboard", verifyToken, getLocationIotDashboardHandler);

export default router;
