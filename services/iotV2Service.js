import prisma from "../config/prismaClient.mjs";

const ONLINE_WINDOW_SECONDS = 30;

/**
 * Resolves the active IoT device assigned to (companyId, locationId) and
 * fetches its live & historical telemetry from `odor_readings`.
 */
export async function getLocationOdorDashboard({
  companyId,
  locationId,
  limit = 50,
}) {
  if (!companyId || !locationId) {
    throw new Error("companyId and locationId are required");
  }

  const companyBigInt = BigInt(companyId);
  const locationBigInt = BigInt(locationId);
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);

  const [location, assignment] = await Promise.all([
    prisma.locations.findFirst({
      where: {
        id: locationBigInt,
        company_id: companyBigInt,
        deleted_at: null,
      },
      select: {
        id: true,
        name: true,
        code: true,
        company_id: true,
      },
    }),
    prisma.iot_device_assignments.findFirst({
      where: {
        location_id: locationBigInt,
        is_active: true,
        unassigned_at: null,
        device: {
          company_id: companyBigInt,
          deleted_at: null,
        },
      },
      include: {
        device: {
          select: {
            id: true,
            company_id: true,
            device_code: true,
            name: true,
            hardware_type: true,
            status: true,
            wifi_rssi: true,
            last_seen_at: true,
          },
        },
      },
      orderBy: { assigned_at: "desc" },
    }),
  ]);

  if (!location) {
    return {
      found: false,
      configured: false,
      location: null,
      device: null,
      latest: null,
      history: [],
    };
  }

  const device = assignment?.device || null;
  if (!device) {
    return {
      found: true,
      configured: false,
      location: {
        id: location.id.toString(),
        name: location.name,
        code: location.code,
        company_id: location.company_id.toString(),
      },
      device: null,
      latest: null,
      history: [],
    };
  }

  const readings = await prisma.odor_readings.findMany({
    where: { device_id: device.device_code },
    orderBy: { created_at: "desc" },
    take: safeLimit,
  });

  const latestRaw = readings[0] || null;
  let latest = null;
  if (latestRaw) {
    const createdMs = latestRaw.created_at
      ? new Date(latestRaw.created_at).getTime()
      : 0;
    const secondsSince = createdMs
      ? Math.max(0, Math.round((Date.now() - createdMs) / 1000))
      : null;
    latest = {
      ...latestRaw,
      seconds_since_last_seen: secondsSince,
      is_online:
        secondsSince !== null && secondsSince <= ONLINE_WINDOW_SECONDS,
    };
  }

  return {
    found: true,
    configured: true,
    location: {
      id: location.id.toString(),
      name: location.name,
      code: location.code,
      company_id: location.company_id.toString(),
    },
    device: {
      id: device.id.toString(),
      company_id: device.company_id.toString(),
      device_code: device.device_code,
      name: device.name,
      hardware_type: device.hardware_type,
      status: device.status,
      wifi_rssi: device.wifi_rssi,
      last_seen_at: device.last_seen_at,
    },
    latest,
    history: readings,
  };
}
