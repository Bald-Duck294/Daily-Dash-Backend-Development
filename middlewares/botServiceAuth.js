import crypto from "node:crypto";
import prisma from "../config/prismaClient.mjs";

const BOT_ALLOWED_PATHS = new Set([
  "/api/reports/not-cleaned-washrooms",
  "/api/sla-logs/incidents",
  "/api/cleaning-requests/stats",
  "/api/dashboard/top-locations",
  "/api/dashboard/graph-cleaner-performance",
  "/api/dashboard/activities",
  "/api/dashboard/heat-map",
  "/api/dashboard/counts",
]);

export const botServiceAuth = async (req, res, next) => {
  try {
    const rawKey = req.get("x-bot-key");

    // No bot key provided -> fall back to normal JWT authentication
    if (!rawKey) {
      return next();
    }

    const requestPath = req.originalUrl.split("?")[0];
    if (req.method !== "GET" || !BOT_ALLOWED_PATHS.has(requestPath)) {
      return res.status(403).json({
        success: false,
        message: "Route not permitted for bot key",
      });
    }

    const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");

    const device = await prisma.iot_devices.findFirst({
      where: {
        api_key_hash: keyHash,
        status: "active",
        deleted_at: null,
      },
      select: {
        id: true,
        company_id: true,
      },
    });

    if (!device) {
      return res.status(401).json({
        success: false,
        message: "Invalid or inactive bot key",
      });
    }

    // Update last_seen_at without blocking the response
    prisma.iot_devices
      .update({
        where: { id: device.id },
        data: { last_seen_at: new Date() },
      })
      .catch(() => {});

    // Attach role_id: 2 admin context & enforce tenant isolation
    const companyId = String(device.company_id);
    req.isBotAuth = true;
    req.user = {
      id: Number(device.id),
      role_id: 2,
      company_id: Number(device.company_id),
    };
    req.query.company_id = companyId;
    req.query.companyId = companyId;

    return next();
  } catch (error) {
    console.error("Error in botServiceAuth:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
