import crypto from "node:crypto";
import prisma from "../config/prismaClient.mjs";

export const DEFAULT_ESP32_V2_SENSORS = [
  {
    category: "odor",
    sensor_code: "mq137_nh3",
    label: "Ammonia (NH3)",
    unit: "raw",
    warning_threshold: 2500,
    critical_threshold: 3200,
    config: { cooldown_minutes: 15, direction: "above" },
  },
  {
    category: "odor",
    sensor_code: "mq136_h2s",
    label: "Hydrogen Sulfide (H2S)",
    unit: "raw",
    warning_threshold: 2500,
    critical_threshold: 3200,
    config: { cooldown_minutes: 15, direction: "above" },
  },
  {
    category: "pir_footfall",
    sensor_code: "pir_1",
    label: "PIR Footfall Sensor",
    unit: "count",
    warning_threshold: 40,
    critical_threshold: 60,
    config: { cooldown_minutes: 30, auto_assign_task: true, direction: "above" },
  },
  {
    category: "water_level",
    sensor_code: "water_1",
    label: "Water Tank Level",
    unit: "%",
    warning_threshold: 25,
    critical_threshold: 10,
    config: { cooldown_minutes: 30, direction: "below" },
  },
  {
    category: "climate",
    sensor_code: "dht22_temp",
    label: "Temperature (DHT22)",
    unit: "C",
    warning_threshold: 35,
    critical_threshold: 42,
    config: { cooldown_minutes: 30, direction: "above" },
  },
  {
    category: "climate",
    sensor_code: "dht22_humidity",
    label: "Humidity (DHT22)",
    unit: "%",
    warning_threshold: 80,
    critical_threshold: 90,
    config: { cooldown_minutes: 30, direction: "above" },
  },
];

export const serializeIot = (val) => {
  if (val === null || val === undefined) return val;
  if (typeof val === "bigint") return val.toString();
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) return val.map(serializeIot);
  if (typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeIot(v);
    }
    return out;
  }
  return val;
};

export const sanitizeIotDevice = (device) => {
  if (!device) return device;
  const serialized = serializeIot(device);
  if (Array.isArray(serialized)) {
    return serialized.map((d) => {
      const { api_key_hash, ...rest } = d;
      return { ...rest, has_bot_key: Boolean(api_key_hash) };
    });
  }
  const { api_key_hash, ...rest } = serialized;
  return { ...rest, has_bot_key: Boolean(api_key_hash) };
};

export async function registerDevice({
  companyId,
  deviceCode,
  name,
  hardwareType = "ESP32_V2",
  firmwareVersion = null,
  macAddress = null,
  status = "active",
  claimable = false,
  locationId = null,
  sectionKey = null,
  sensors = null,
  assignedBy = null,
  generateBotKey = false,
}) {
  const companyBigInt = BigInt(companyId);
  const cleanCode = String(deviceCode).trim();
  const sensorList = Array.isArray(sensors) ? sensors : [];
  const shouldGenerateKey =
    Boolean(generateBotKey) || hardwareType === "ESP32_S3_VOICE_BOT";
  const rawKey = shouldGenerateKey ? crypto.randomBytes(32).toString("hex") : null;
  const keyHash = rawKey
    ? crypto.createHash("sha256").update(rawKey).digest("hex")
    : null;

  const created = await prisma.$transaction(async (tx) => {
    const device = await tx.iot_devices.create({
      data: {
        company_id: companyBigInt,
        device_code: cleanCode,
        name: String(name || cleanCode).trim(),
        hardware_type: hardwareType,
        firmware_version: firmwareVersion,
        mac_address: macAddress,
        status: status || "active",
        claimable: Boolean(claimable),
        ...(keyHash ? { api_key_hash: keyHash } : {}),
      },
    });

    if (sensorList.length > 0) {
      await tx.iot_device_sensors.createMany({
        data: sensorList.map((s) => ({
          device_id: device.id,
          category: String(s.category || "odor"),
          sensor_code: String(s.sensor_code),
          label: String(s.label || s.sensor_code),
          unit: s.unit || null,
          warning_threshold:
            s.warning_threshold !== undefined && s.warning_threshold !== null
              ? Number(s.warning_threshold)
              : null,
          critical_threshold:
            s.critical_threshold !== undefined && s.critical_threshold !== null
              ? Number(s.critical_threshold)
              : null,
          config: s.config ?? undefined,
          is_active: s.is_active !== undefined ? Boolean(s.is_active) : true,
        })),
      });
    }

    if (locationId) {
      await tx.iot_device_assignments.create({
        data: {
          company_id: companyBigInt,
          device_id: device.id,
          location_id: BigInt(locationId),
          section_key: sectionKey || null,
          is_active: true,
          assigned_by: assignedBy ? BigInt(assignedBy) : null,
        },
      });
    }

    return tx.iot_devices.findUnique({
      where: { id: device.id },
      include: {
        sensors: { orderBy: { id: "asc" } },
        assignments: {
          where: { is_active: true },
          include: { location: { select: { id: true, name: true, city: true } } },
        },
      },
    });
  });

  const out = sanitizeIotDevice(created);
  if (rawKey) {
    out.bot_key = rawKey;
  }
  return out;
}

export async function listDevices({ companyId, status = null, locationId = null }) {
  const where = {
    deleted_at: null,
    ...(companyId ? { company_id: BigInt(companyId) } : {}),
    ...(status ? { status } : {}),
    ...(locationId
      ? {
          assignments: {
            some: { location_id: BigInt(locationId), is_active: true },
          },
        }
      : {}),
  };

  const devices = await prisma.iot_devices.findMany({
    where,
    include: {
      company: { select: { id: true, name: true } },
      sensors: { orderBy: { id: "asc" } },
      assignments: {
        where: { is_active: true },
        include: { location: { select: { id: true, name: true, city: true } } },
        take: 1,
      },
    },
    orderBy: { created_at: "desc" },
  });

  return sanitizeIotDevice(devices);
}

export async function getDeviceById(deviceId, companyId = null) {
  const device = await prisma.iot_devices.findFirst({
    where: {
      id: BigInt(deviceId),
      deleted_at: null,
      ...(companyId ? { company_id: BigInt(companyId) } : {}),
    },
    include: {
      company: { select: { id: true, name: true } },
      sensors: { orderBy: { id: "asc" } },
      assignments: {
        orderBy: { assigned_at: "desc" },
        include: { location: { select: { id: true, name: true, city: true } } },
      },
    },
  });
  return sanitizeIotDevice(device);
}

export async function assignDeviceToLocation({
  deviceId,
  companyId,
  locationId,
  sectionKey = null,
  assignedBy = null,
}) {
  const deviceBigInt = BigInt(deviceId);
  const companyBigInt = BigInt(companyId);

  const updated = await prisma.$transaction(async (tx) => {
    await tx.iot_device_assignments.updateMany({
      where: { device_id: deviceBigInt, is_active: true },
      data: { is_active: false, unassigned_at: new Date() },
    });

    if (locationId) {
      await tx.iot_device_assignments.create({
        data: {
          company_id: companyBigInt,
          device_id: deviceBigInt,
          location_id: BigInt(locationId),
          section_key: sectionKey || null,
          is_active: true,
          assigned_by: assignedBy ? BigInt(assignedBy) : null,
        },
      });
    }

    return tx.iot_devices.findUnique({
      where: { id: deviceBigInt },
      include: {
        sensors: { orderBy: { id: "asc" } },
        assignments: {
          where: { is_active: true },
          include: { location: { select: { id: true, name: true, city: true } } },
          take: 1,
        },
      },
    });
  });

  return serializeIot(updated);
}

export async function updateSensorThresholds({
  sensorId,
  warningThreshold,
  criticalThreshold,
  isActive,
  config,
}) {
  const data = {};
  if (warningThreshold !== undefined) {
    data.warning_threshold =
      warningThreshold === null || warningThreshold === ""
        ? null
        : Number(warningThreshold);
  }
  if (criticalThreshold !== undefined) {
    data.critical_threshold =
      criticalThreshold === null || criticalThreshold === ""
        ? null
        : Number(criticalThreshold);
  }
  if (isActive !== undefined) data.is_active = Boolean(isActive);
  if (config !== undefined && typeof config === "object") data.config = config;

  const updated = await prisma.iot_device_sensors.update({
    where: { id: BigInt(sensorId) },
    data,
  });

  return serializeIot(updated);
}

export async function updateDevice({
  deviceId,
  name,
  deviceCode,
  companyId,
  hardwareType,
  firmwareVersion,
  macAddress,
  status,
  claimable,
}) {
  const deviceBigInt = BigInt(deviceId);
  const data = {};
  if (name !== undefined) data.name = String(name).trim();
  if (deviceCode !== undefined) data.device_code = String(deviceCode).trim();
  if (companyId !== undefined && companyId !== null && companyId !== "") {
    data.company_id = BigInt(companyId);
  }
  if (hardwareType !== undefined) data.hardware_type = String(hardwareType).trim();
  if (firmwareVersion !== undefined) {
    data.firmware_version = firmwareVersion ? String(firmwareVersion).trim() : null;
  }
  if (macAddress !== undefined) {
    data.mac_address = macAddress ? String(macAddress).trim() : null;
  }
  if (status !== undefined) data.status = String(status).trim();
  if (claimable !== undefined) data.claimable = Boolean(claimable);

  const updated = await prisma.iot_devices.update({
    where: { id: deviceBigInt },
    data,
    include: {
      company: { select: { id: true, name: true } },
      sensors: { orderBy: { id: "asc" } },
      assignments: {
        where: { is_active: true },
        include: { location: { select: { id: true, name: true, city: true } } },
        take: 1,
      },
    },
  });

  return serializeIot(updated);
}

export async function deleteDevice(deviceId) {
  const deviceBigInt = BigInt(deviceId);
  const deleted = await prisma.$transaction(async (tx) => {
    await tx.iot_device_assignments.updateMany({
      where: { device_id: deviceBigInt, is_active: true },
      data: { is_active: false, unassigned_at: new Date() },
    });

    return tx.iot_devices.update({
      where: { id: deviceBigInt },
      data: { deleted_at: new Date(), status: "inactive" },
      select: { id: true, device_code: true },
    });
  });

  return serializeIot(deleted);
}

export async function addDeviceSensor({
  deviceId,
  category = "odor",
  sensorCode,
  label,
  unit = null,
  warningThreshold = null,
  criticalThreshold = null,
  config = null,
}) {
  const created = await prisma.iot_device_sensors.create({
    data: {
      device_id: BigInt(deviceId),
      category: String(category || "odor"),
      sensor_code: String(sensorCode).trim(),
      label: String(label || sensorCode).trim(),
      unit: unit ? String(unit).trim() : null,
      warning_threshold:
        warningThreshold === null || warningThreshold === "" || warningThreshold === undefined
          ? null
          : Number(warningThreshold),
      critical_threshold:
        criticalThreshold === null || criticalThreshold === "" || criticalThreshold === undefined
          ? null
          : Number(criticalThreshold),
      config: config && typeof config === "object" ? config : { cooldown_minutes: 15, direction: "above" },
      is_active: true,
    },
  });

  const out = sanitizeIotDevice(created);
  if (rawKey) {
    out.bot_key = rawKey;
  }
  return out;
}

export async function deleteDeviceSensor(sensorId) {
  const deleted = await prisma.iot_device_sensors.delete({
    where: { id: BigInt(sensorId) },
    select: { id: true, sensor_code: true, device_id: true },
  });
  return serializeIot(deleted);
}
