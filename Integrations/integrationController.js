import crypto from "crypto";
import jwt from "jsonwebtoken";
import prisma from "../config/prismaClient.mjs";
import redisClient from "../config/redis.js";
import RBACFilterService from "../utils/rbacFilterService.js";
import {
  SAHAJ_REPORT_CATALOG,
  REPORT_BY_KEY,
  serializeReportMeta,
} from "./reportCatalog.js";
import {
  FORMAT_META,
  buildReportFileBuffer,
} from "./reportFileGenerator.js";

const ALLOWED_ROLE_IDS = new Set([1, 2, 3, 6, 7, 8]);
const SUPER_ADMIN_ROLE_ID = 1;
const DOWNLOAD_TTL_SECONDS = 900;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const getJwtSecret = () =>
  process.env.JWT_SECRETS?.trim() ||
  process.env.JWT_SECRET?.trim() ||
  "53-0t9wgwpowgjp3-i3itdglkn";

const normalizePhone = (raw) => {
  if (raw === null || raw === undefined) return null;
  let phone = String(raw).trim().replace(/[\s()-]/g, "");
  if (phone.startsWith("+91")) {
    phone = phone.slice(3);
  } else if (phone.startsWith("91") && phone.length === 12) {
    phone = phone.slice(2);
  }
  return /^\d{10}$/.test(phone) ? phone : null;
};

const isSlaActiveForCompany = async (companyId) => {
  const cfg = await prisma.configurations.findFirst({
    where: {
      company_id: BigInt(companyId),
      name: "sla_rules",
      is_active: true,
    },
    select: { id: true },
  });
  return Boolean(cfg);
};

const isValidDateStr = (value) => {
  if (!DATE_REGEX.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
};

/**
 * Invokes an existing reportController handler in-process with RBAC context
 * and captures its HTTP status + JSON payload without touching the network.
 */
const invokeReportHandler = (handler, { user, query }) =>
  new Promise((resolve, reject) => {
    let statusCode = 200;
    const mockReq = { user, query };
    const mockRes = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(body) {
        resolve({ statusCode, body });
        return this;
      },
      send(body) {
        resolve({ statusCode, body });
        return this;
      },
    };

    Promise.resolve(handler(mockReq, mockRes)).catch(reject);
  });

const sha256 = (value) =>
  crypto.createHash("sha256").update(String(value)).digest("hex");

const sanitizeFilters = (rawFilters) => {
  if (!rawFilters || typeof rawFilters !== "object") return {};
  const cleaned = {};
  for (const [key, value] of Object.entries(rawFilters)) {
    if (value === null || value === undefined) continue;
    const str = String(value).trim();
    if (!str || str.toLowerCase() === "all") continue;
    cleaned[key] = value;
  }
  return cleaned;
};

const toBigIntSafe = (value) => {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  if (!/^\d+$/.test(str)) return null;
  try {
    return BigInt(str);
  } catch {
    return null;
  }
};

const formatOption = (id, title, description = "") => ({
  id: String(id),
  title: String(title || "").trim().slice(0, 24),
  description: String(description || "").trim().slice(0, 72),
});

const STATIC_FILTER_OPTIONS = {
  status_filter: [
    formatOption("all", "All Statuses", "Include all cleaning task statuses"),
    formatOption("completed", "Completed", "Finished cleaning tasks"),
    formatOption("ongoing", "Ongoing", "In-progress cleaning tasks"),
    formatOption("incomplete", "Incomplete", "Unfinished cleaning tasks"),
    formatOption("overdue", "Overdue", "Tasks past scheduled SLA time"),
  ],
  status: [
    formatOption("all", "All Attendance", "Include all attendance statuses"),
    formatOption("present", "Present", "Marked present on duty"),
    formatOption("absent", "Absent", "Marked absent on duty"),
  ],
  review_filter: [
    formatOption("all", "All Locations", "Include reviewed & unreviewed"),
    formatOption("reviewed", "Reviewed", "Locations with completed reviews"),
    formatOption("unreviewed", "Unreviewed", "Locations pending review"),
  ],
};

/**
 * Resolves and validates a WhatsApp user against companyId and ALLOWED_ROLE_IDS.
 * Superadmins (role_id = 1) can access any active, non-deleted company regardless
 * of whether their user.company_id is null or assigned to another company.
 */
const resolveAuthorizedUser = async ({ phone, companyId }) => {
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) {
    return {
      error: {
        status: 400,
        errorCode: "FORBIDDEN_REPORT",
        message: "Valid 10-digit Indian phone number is required",
      },
    };
  }

  const targetCompanyId = toBigIntSafe(companyId);
  if (!companyId || targetCompanyId === null) {
    return {
      error: {
        status: 400,
        errorCode: "COMPANY_NOT_FOUND",
        message: "Valid companyId is required",
      },
    };
  }

  const user = await prisma.users.findUnique({
    where: { phone: normalizedPhone },
    include: {
      role: { select: { id: true, name: true, permissions: true } },
      companies: { select: { id: true, name: true, status: true, deleted_at: true } },
    },
  });

  if (
    !user ||
    user.deleted_at ||
    !ALLOWED_ROLE_IDS.has(Number(user.role_id))
  ) {
    return {
      error: {
        status: 403,
        errorCode: "FORBIDDEN_REPORT",
        message: "User is not authorized to access reports",
      },
    };
  }

  const isSuperAdmin = Number(user.role_id) === SUPER_ADMIN_ROLE_ID;
  let effectiveCompany = user.companies;
  let effectiveCompanyId = user.company_id;

  if (isSuperAdmin) {
    const targetCompany = await prisma.companies.findFirst({
      where: {
        id: targetCompanyId,
        deleted_at: null,
        status: true,
      },
      select: { id: true, name: true, status: true, deleted_at: true },
    });

    if (!targetCompany) {
      return {
        error: {
          status: 404,
          errorCode: "COMPANY_NOT_FOUND",
          message: "Company not found",
        },
      };
    }

    effectiveCompany = targetCompany;
    effectiveCompanyId = targetCompany.id;
  } else {
    if (!user.company_id || user.company_id.toString() !== targetCompanyId.toString()) {
      return {
        error: {
          status: 403,
          errorCode: "COMPANY_NOT_FOUND",
          message: "User does not belong to the specified company",
        },
      };
    }

    if (!user.companies || user.companies.deleted_at) {
      return {
        error: {
          status: 404,
          errorCode: "COMPANY_NOT_FOUND",
          message: "Company not found",
        },
      };
    }
  }

  const reqUser = {
    id: user.id.toString(),
    role_id: Number(user.role_id),
    company_id: effectiveCompanyId,
    email: user.email,
    permissions: user.role?.permissions || [],
    role: user.role,
  };

  return { user, reqUser, company: effectiveCompany, effectiveCompanyId };
};

/**
 * POST /api/integrations/sahaj/user-context
 */
export const getUserContext = async (req, res) => {
  try {
    const normalizedPhone = normalizePhone(req.body?.phone);
    if (!normalizedPhone) {
      return res.status(200).json({
        success: true,
        found: false,
        portal: "SAFAI",
        companies: [],
      });
    }

    const user = await prisma.users.findUnique({
      where: { phone: normalizedPhone },
      include: {
        role: { select: { id: true, name: true, permissions: true } },
        companies: { select: { id: true, name: true, status: true, deleted_at: true } },
      },
    });

    if (
      !user ||
      user.deleted_at ||
      !ALLOWED_ROLE_IDS.has(Number(user.role_id))
    ) {
      return res.status(200).json({
        success: true,
        found: false,
        portal: "SAFAI",
        companies: [],
      });
    }

    const roleName = String(user.role?.name || "USER")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "_");
    const isSuperAdmin = Number(user.role_id) === SUPER_ADMIN_ROLE_ID;

    let companiesPayload = [];

    if (isSuperAdmin) {
      const allCompanies = await prisma.companies.findMany({
        where: {
          deleted_at: null,
          status: true,
        },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });

      if (allCompanies.length === 0) {
        return res.status(200).json({
          success: true,
          found: false,
          portal: "SAFAI",
          companies: [],
        });
      }

      const slaConfigs = await prisma.configurations.findMany({
        where: {
          company_id: { in: allCompanies.map((c) => c.id) },
          name: "sla_rules",
          is_active: true,
        },
        select: { company_id: true },
      });
      const slaCompanyIds = new Set(
        slaConfigs.map((cfg) => cfg.company_id.toString()),
      );

      companiesPayload = allCompanies.map((company) => {
        const slaActive = slaCompanyIds.has(company.id.toString());
        return {
          companyId: company.id.toString(),
          companyName: company.name || "Safai Organization",
          role: roleName,
          reports: SAHAJ_REPORT_CATALOG.filter(
            (r) => !r.requiresSla || slaActive,
          ).map(serializeReportMeta),
        };
      });
    } else {
      if (!user.company_id || !user.companies || user.companies.deleted_at) {
        return res.status(200).json({
          success: true,
          found: false,
          portal: "SAFAI",
          companies: [],
        });
      }

      const slaActive = await isSlaActiveForCompany(user.company_id);
      const allowedReports = SAHAJ_REPORT_CATALOG.filter(
        (r) => !r.requiresSla || slaActive,
      ).map(serializeReportMeta);

      companiesPayload = [
        {
          companyId: user.companies.id.toString(),
          companyName: user.companies.name || "Safai Organization",
          role: roleName,
          reports: allowedReports,
        },
      ];
    }

    return res.status(200).json({
      success: true,
      found: true,
      portal: "SAFAI",
      portalLabel: "Safai Portal",
      user: {
        id: user.id.toString(),
        name: user.name || "User",
        phone: user.phone,
      },
      companies: companiesPayload,
    });
  } catch (error) {
    console.error("[SAHAJ] user-context error:", error);
    return res.status(500).json({
      success: false,
      errorCode: "INTERNAL_ERROR",
      message: "Failed to resolve user context",
    });
  }
};

/**
 * POST /api/integrations/sahaj/filter-options
 */
export const getFilterOptions = async (req, res) => {
  try {
    const { phone, companyId, filterKey, filters = {} } = req.body || {};

    if (!filterKey) {
      return res.status(400).json({
        success: false,
        errorCode: "INVALID_FILTER_KEY",
        message: "filterKey is required",
      });
    }

    const { reqUser, effectiveCompanyId, error } = await resolveAuthorizedUser({
      phone,
      companyId,
    });
    if (error) {
      return res.status(error.status).json({
        success: false,
        errorCode: error.errorCode,
        message: error.message,
      });
    }

    if (STATIC_FILTER_OPTIONS[filterKey]) {
      return res.status(200).json({
        success: true,
        filterKey,
        options: STATIC_FILTER_OPTIONS[filterKey],
      });
    }

    const cleanFilters = sanitizeFilters(filters);

    if (filterKey === "type_id") {
      const locationFilter = await RBACFilterService.getLocationFilter(reqUser);
      const isUnrestricted = reqUser.role_id === 1 || reqUser.role_id === 2;

      let typeWhere = { company_id: effectiveCompanyId, deleted_at: null };
      if (!isUnrestricted) {
        const accessibleLocations = await prisma.locations.findMany({
          where: {
            company_id: effectiveCompanyId,
            deleted_at: null,
            ...locationFilter,
            type_id: { not: null },
          },
          select: { type_id: true },
        });
        const accessibleTypeIds = [
          ...new Set(accessibleLocations.map((l) => l.type_id).filter(Boolean)),
        ];
        if (accessibleTypeIds.length === 0) {
          return res.status(200).json({
            success: true,
            filterKey,
            options: [formatOption("all", "All Zones", "Include all accessible zones")],
          });
        }
        typeWhere = { ...typeWhere, id: { in: accessibleTypeIds } };
      }

      const zones = await prisma.location_types.findMany({
        where: typeWhere,
        select: {
          id: true,
          name: true,
          location_types: { select: { name: true } },
        },
        orderBy: [{ sort_order: "asc" }, { name: "asc" }],
        take: 200,
      });

      return res.status(200).json({
        success: true,
        filterKey,
        options: [
          formatOption("all", "All Zones", "Include all accessible zones"),
          ...zones.map((z) =>
            formatOption(
              z.id,
              z.name,
              z.location_types?.name
                ? `Parent: ${z.location_types.name}`
                : "Zone / Location Type",
            ),
          ),
        ],
      });
    }

    if (filterKey === "location_id") {
      const locationFilter = await RBACFilterService.getLocationFilter(reqUser);
      const where = {
        company_id: effectiveCompanyId,
        deleted_at: null,
        ...locationFilter,
      };

      const parentTypeId = toBigIntSafe(cleanFilters.type_id);
      if (parentTypeId !== null) {
        const subZones = await prisma.location_types.findMany({
          where: { parent_id: parentTypeId, deleted_at: null },
          select: { id: true },
        });
        where.type_id = { in: [parentTypeId, ...subZones.map((s) => s.id)] };
      }

      const locations = await prisma.locations.findMany({
        where,
        select: {
          id: true,
          name: true,
          city: true,
          location_types: { select: { name: true } },
        },
        orderBy: { name: "asc" },
        take: 200,
      });

      return res.status(200).json({
        success: true,
        filterKey,
        options: [
          formatOption(
            "all",
            "All Locations",
            "Include all accessible washrooms",
          ),
          ...locations.map((loc) =>
            formatOption(
              loc.id,
              loc.name,
              loc.location_types?.name || loc.city || "Washroom",
            ),
          ),
        ],
      });
    }

    if (filterKey === "cleaner_id") {
      const userFilter = await RBACFilterService.getUserFilter(reqUser);
      const cleanerWhere = {
        company_id: effectiveCompanyId,
        deleted_at: null,
        role_id: 5,
        ...userFilter,
      };

      const filterLocationId = toBigIntSafe(cleanFilters.location_id);
      const filterTypeId = toBigIntSafe(cleanFilters.type_id);

      if (filterLocationId !== null || filterTypeId !== null) {
        const assignmentWhere = {
          company_id: effectiveCompanyId,
          released_on: null,
          deleted_at: null,
          status: "assigned",
        };

        if (filterLocationId !== null) {
          assignmentWhere.location_id = filterLocationId;
        } else if (filterTypeId !== null) {
          const subZones = await prisma.location_types.findMany({
            where: { parent_id: filterTypeId, deleted_at: null },
            select: { id: true },
          });
          const typeIds = [filterTypeId, ...subZones.map((s) => s.id)];
          const locsInZone = await prisma.locations.findMany({
            where: {
              company_id: effectiveCompanyId,
              deleted_at: null,
              type_id: { in: typeIds },
            },
            select: { id: true },
          });
          const locIds = locsInZone.map((l) => l.id);
          if (locIds.length === 0) {
            return res.status(200).json({
              success: true,
              filterKey,
              options: [
                formatOption("all", "All Cleaners", "Include all accessible cleaners"),
              ],
            });
          }
          assignmentWhere.location_id = { in: locIds };
        }

        const assignments = await prisma.cleaner_assignments.findMany({
          where: assignmentWhere,
          select: { cleaner_user_id: true },
        });
        const cascadedIds = [
          ...new Set(assignments.map((a) => a.cleaner_user_id).filter(Boolean)),
        ];

        if (cascadedIds.length === 0) {
          return res.status(200).json({
            success: true,
            filterKey,
            options: [
              formatOption("all", "All Cleaners", "Include all accessible cleaners"),
            ],
          });
        }

        // Intersect with RBAC userFilter if present
        if (cleanerWhere.id?.in) {
          const allowedSet = new Set(cleanerWhere.id.in.map((id) => id.toString()));
          cleanerWhere.id = {
            in: cascadedIds.filter((id) => allowedSet.has(id.toString())),
          };
        } else {
          cleanerWhere.id = { in: cascadedIds };
        }
      }

      const cleaners = await prisma.users.findMany({
        where: cleanerWhere,
        select: { id: true, name: true, phone: true },
        orderBy: { name: "asc" },
        take: 200,
      });

      return res.status(200).json({
        success: true,
        filterKey,
        options: [
          formatOption("all", "All Cleaners", "Include all accessible cleaners"),
          ...cleaners.map((c) =>
            formatOption(
              c.id,
              c.name || "Cleaner",
              c.phone ? `Phone: ${c.phone}` : "Cleaner",
            ),
          ),
        ],
      });
    }

    return res.status(400).json({
      success: false,
      errorCode: "INVALID_FILTER_KEY",
      message: `Unsupported filterKey: ${filterKey}`,
    });
  } catch (error) {
    console.error("[SAHAJ] filter-options error:", error);
    return res.status(500).json({
      success: false,
      errorCode: "INTERNAL_ERROR",
      message: "Failed to load filter options",
    });
  }
};

/**
 * POST /api/integrations/sahaj/reports/generate
 */
export const generateReport = async (req, res) => {
  try {
    const {
      phone,
      companyId,
      reportKey,
      format = "pdf",
      fromDate,
      toDate,
      filters = {},
    } = req.body || {};

    const reportDef = REPORT_BY_KEY.get(reportKey);
    if (!reportDef) {
      return res.status(403).json({
        success: false,
        errorCode: "FORBIDDEN_REPORT",
        message: `Unknown or unsupported reportKey: ${reportKey}`,
      });
    }

    const normalizedFormat = String(format || "pdf").toLowerCase();
    if (!FORMAT_META[normalizedFormat]) {
      return res.status(400).json({
        success: false,
        errorCode: "FORBIDDEN_REPORT",
        message: `Unsupported format '${format}'. Allowed: pdf, xlsx`,
      });
    }

    // Validate dates
    if (reportDef.requiresDateRange && (!fromDate || !toDate)) {
      return res.status(400).json({
        success: false,
        errorCode: "INVALID_DATE_RANGE",
        message: "fromDate and toDate (YYYY-MM-DD) are required for this report",
      });
    }

    if ((fromDate && !isValidDateStr(fromDate)) || (toDate && !isValidDateStr(toDate))) {
      return res.status(400).json({
        success: false,
        errorCode: "INVALID_DATE_RANGE",
        message: "Dates must be valid YYYY-MM-DD strings",
      });
    }

    if (fromDate && toDate && fromDate > toDate) {
      return res.status(400).json({
        success: false,
        errorCode: "INVALID_DATE_RANGE",
        message: "fromDate cannot be after toDate",
      });
    }

    const { user, reqUser, company, effectiveCompanyId, error } =
      await resolveAuthorizedUser({
        phone,
        companyId,
      });
    if (error) {
      return res.status(error.status).json({
        success: false,
        errorCode: error.errorCode,
        message: error.message,
      });
    }

    // SLA guard for penalty reports
    if (reportDef.requiresSla) {
      const slaActive = await isSlaActiveForCompany(effectiveCompanyId);
      if (!slaActive) {
        return res.status(403).json({
          success: false,
          errorCode: "FORBIDDEN_REPORT",
          message: "SLA penalty module is not active for this company",
        });
      }
    }

    const cleanFilters = sanitizeFilters(filters);
    const query = {
      company_id: effectiveCompanyId.toString(),
      ...(fromDate && { start_date: fromDate }),
      ...(toDate && { end_date: toDate }),
      ...cleanFilters,
    };

    const { statusCode, body } = await invokeReportHandler(reportDef.handler, {
      user: reqUser,
      query,
    });

    if (statusCode >= 400) {
      const errorCode =
        statusCode === 403
          ? "FORBIDDEN_REPORT"
          : statusCode === 404
            ? "COMPANY_NOT_FOUND"
            : "INTERNAL_ERROR";
      return res.status(statusCode).json({
        success: false,
        errorCode,
        message: body?.message || "Failed to generate report",
      });
    }

    if (!reportDef.hasData(body) || statusCode === 204) {
      return res.status(404).json({
        success: false,
        errorCode: "REPORT_EMPTY",
        message: "No records found for the selected criteria",
      });
    }

    // Resolve human-readable filter labels for portal header metadata
    const [zoneRow, locationRow, cleanerRow] = await Promise.all([
      toBigIntSafe(cleanFilters.type_id) !== null
        ? prisma.location_types.findFirst({
            where: {
              id: toBigIntSafe(cleanFilters.type_id),
              company_id: effectiveCompanyId,
            },
            select: { name: true },
          })
        : null,
      toBigIntSafe(cleanFilters.location_id) !== null
        ? prisma.locations.findFirst({
            where: {
              id: toBigIntSafe(cleanFilters.location_id),
              company_id: effectiveCompanyId,
            },
            select: { name: true },
          })
        : null,
      toBigIntSafe(cleanFilters.cleaner_id) !== null
        ? prisma.users.findFirst({
            where: {
              id: toBigIntSafe(cleanFilters.cleaner_id),
              company_id: effectiveCompanyId,
            },
            select: { name: true },
          })
        : null,
    ]);

    const fileBuffer = await buildReportFileBuffer({
      reportKey,
      format: normalizedFormat,
      rawBody: body,
      contextMeta: {
        companyName: company.name,
        companyLogoUrl: company.logo_url || null,
        startDate: fromDate,
        endDate: toDate,
        reportTitle: reportDef.title,
        zoneLabel: zoneRow?.name || "All Zones",
        locationLabel: locationRow?.name || null,
        cleanerLabel: cleanerRow?.name || null,
      },
    });

    const { ext, mimeType } = FORMAT_META[normalizedFormat];
    const safeTitle = reportDef.title.replace(/[^a-zA-Z0-9]+/g, "_");
    const dateSuffix =
      fromDate && toDate
        ? `${fromDate}_to_${toDate}`
        : fromDate || toDate || new Date().toISOString().split("T")[0];
    const fileName = `${safeTitle}_${dateSuffix}.${ext}`;

    const token = jwt.sign(
      {
        jti: crypto.randomUUID(),
        reportKey,
        companyId: effectiveCompanyId.toString(),
        userId: user.id.toString(),
      },
      getJwtSecret(),
      { expiresIn: DOWNLOAD_TTL_SECONDS },
    );

    const redisKey = `sahaj:dl:${sha256(token)}`;
    await redisClient.set(
      redisKey,
      JSON.stringify({
        bufferBase64: fileBuffer.toString("base64"),
        fileName,
        mimeType,
      }),
      { EX: DOWNLOAD_TTL_SECONDS },
    );

    const proto =
      req.headers["x-forwarded-proto"]?.split(",")[0]?.trim() ||
      req.protocol ||
      "https";
    const host = req.headers["x-forwarded-host"] || req.get("host");
    const downloadUrl = `${proto}://${host}/api/integrations/sahaj/download/${token}`;

    return res.status(200).json({
      success: true,
      fileName,
      mimeType,
      downloadUrl,
      expiresInSeconds: DOWNLOAD_TTL_SECONDS,
    });
  } catch (error) {
    console.error("[SAHAJ] reports/generate error:", error);
    return res.status(500).json({
      success: false,
      errorCode: "INTERNAL_ERROR",
      message: "Failed to generate report file",
    });
  }
};

/**
 * GET /api/integrations/sahaj/download/:token
 * Public, unauthenticated endpoint for Meta/WhatsApp servers.
 */
export const downloadReport = async (req, res) => {
  try {
    const { token } = req.params;
    if (!token) {
      return res.status(404).json({
        success: false,
        errorCode: "NOT_FOUND",
        message: "Download token is missing",
      });
    }

    try {
      jwt.verify(token, getJwtSecret());
    } catch {
      return res.status(404).json({
        success: false,
        errorCode: "EXPIRED_OR_INVALID",
        message: "Download link is invalid or has expired",
      });
    }

    const redisKey = `sahaj:dl:${sha256(token)}`;
    const cached = await redisClient.get(redisKey);
    if (!cached) {
      return res.status(404).json({
        success: false,
        errorCode: "EXPIRED_OR_NOT_FOUND",
        message: "Report file has expired or was not found",
      });
    }

    const { bufferBase64, fileName, mimeType } = JSON.parse(cached);
    const buffer = Buffer.from(bufferBase64, "base64");

    res.setHeader("Content-Type", mimeType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${fileName}"`,
    );
    res.setHeader("Content-Length", buffer.length);
    res.setHeader("Cache-Control", "no-store");

    return res.status(200).send(buffer);
  } catch (error) {
    console.error("[SAHAJ] download error:", error);
    return res.status(500).json({
      success: false,
      errorCode: "INTERNAL_ERROR",
      message: "Failed to download report file",
    });
  }
};
