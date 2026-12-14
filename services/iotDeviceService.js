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

export async function registerDevice({
  companyId,
  deviceCode,
  name,
  hardwareType = "ESP32_V2",
  firmwareVersion = null,
  macAddress = null,
  locationId = null,
  sectionKey = null,
  sensors = null,
  assignedBy = null,
}) {
  const companyBigInt = BigInt(companyId);
  const cleanCode = String(deviceCode).trim();
  const sensorList =
    Array.isArray(sensors) && sensors.length > 0
      ? sensors
      : DEFAULT_ESP32_V2_SENSORS;

  const created = await prisma.$transaction(async (tx) => {
    const device = await tx.iot_devices.create({
      data: {
        company_id: companyBigInt,
        device_code: cleanCode,
        name: String(name || cleanCode).trim(),
        hardware_type: hardwareType,
        firmware_version: firmwareVersion,
        mac_address: macAddress,
        status: "active",
      },
    });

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

  return serializeIot(created);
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
      sensors: { orderBy: { id: "asc" } },
      assignments: {
        where: { is_active: true },
        include: { location: { select: { id: true, name: true, city: true } } },
        take: 1,
      },
    },
    orderBy: { created_at: "desc" },
  });

  return serializeIot(devices);
}

export async function getDeviceById(deviceId, companyId = null) {
  const device = await prisma.iot_devices.findFirst({
    where: {
      id: BigInt(deviceId),
      deleted_at: null,
      ...(companyId ? { company_id: BigInt(companyId) } : {}),
    },
    include: {
      sensors: { orderBy: { id: "asc" } },
      assignments: {
        orderBy: { assigned_at: "desc" },
        include: { location: { select: { id: true, name: true, city: true } } },
      },
    },
  });
  return serializeIot(device);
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
