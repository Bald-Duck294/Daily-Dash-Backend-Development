import nodemailer from "nodemailer";
import prisma from "../config/prismaClient.mjs";
import { getWashroomReport } from "../controller/reportController.js";
import { buildReportFileBuffer } from "../Integrations/reportFileGenerator.js";

function getIstDateString(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function formatIstDateTime(dateValue) {
  if (!dateValue) return "Never";
  const d = new Date(dateValue);
  if (isNaN(d.getTime())) return "Never";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Resolves all active Admin users (role_id === 2) with valid emails for the given company,
 * including both company-level admins and admins assigned via cleaner_assignments.
 */
export async function getCompanyAssignedAdmins(companyId) {
  const companyIdBigInt = BigInt(companyId);

  const [companyAdmins, assignmentAdmins] = await Promise.all([
    prisma.users.findMany({
      where: {
        company_id: companyIdBigInt,
        role_id: 2,
        deleted_at: null,
        email: { not: null },
      },
      select: { id: true, name: true, email: true },
    }),
    prisma.cleaner_assignments.findMany({
      where: {
        company_id: companyIdBigInt,
        deleted_at: null,
        cleaner_user: {
          role_id: 2,
          deleted_at: null,
          email: { not: null },
        },
      },
      select: {
        cleaner_user: {
          select: { id: true, name: true, email: true },
        },
      },
    }),
  ]);

  const adminByEmail = new Map();
  for (const u of companyAdmins) {
    const email = String(u.email || "").trim().toLowerCase();
    if (email && email.includes("@")) {
      adminByEmail.set(email, { id: u.id.toString(), name: u.name || "Admin", email });
    }
  }
  for (const row of assignmentAdmins) {
    const u = row.cleaner_user;
    if (!u) continue;
    const email = String(u.email || "").trim().toLowerCase();
    if (email && email.includes("@") && !adminByEmail.has(email)) {
      adminByEmail.set(email, { id: u.id.toString(), name: u.name || "Admin", email });
    }
  }

  return Array.from(adminByEmail.values());
}

/**
 * Fetches All Washrooms Report metrics for a company across [startDate, endDate].
 */
export async function getAllWashroomsReportData({ companyId, startDate, endDate }) {
  const companyIdBigInt = BigInt(companyId);

  const company = await prisma.companies.findUnique({
    where: { id: companyIdBigInt },
    select: { id: true, name: true },
  });

  if (!company) {
    throw new Error(`Company #${companyId} not found`);
  }

  const startStr = startDate || getIstDateString();
  const endStr = endDate || startStr;

  const startDateTime = new Date(`${startStr}T00:00:00.000+05:30`);
  const endDateTime = new Date(`${endStr}T23:59:59.999+05:30`);

  const locations = await prisma.locations.findMany({
    where: {
      company_id: companyIdBigInt,
      status: true,
      deleted_at: null,
    },
    select: {
      id: true,
      name: true,
      location_types: { select: { name: true } },
    },
    orderBy: { name: "asc" },
  });

  const locationIds = locations.map((l) => l.id);

  const reviews = locationIds.length
    ? await prisma.cleaner_review.findMany({
        where: {
          company_id: companyIdBigInt,
          location_id: { in: locationIds },
          created_at: { gte: startDateTime, lte: endDateTime },
        },
        select: {
          location_id: true,
          status: true,
          score: true,
          created_at: true,
        },
        orderBy: { created_at: "desc" },
      })
    : [];

  const reviewsByLoc = new Map();
  for (const r of reviews) {
    const key = r.location_id?.toString();
    if (!key) continue;
    if (!reviewsByLoc.has(key)) reviewsByLoc.set(key, []);
    reviewsByLoc.get(key).push(r);
  }

  const rows = locations.map((loc, idx) => {
    const locReviews = reviewsByLoc.get(loc.id.toString()) || [];
    const completed = locReviews.filter((r) => r.status === "completed");
    const scored = locReviews.filter((r) => r.score !== null && r.score !== undefined);
    const avgScore =
      scored.length > 0
        ? Number(
            (
              scored.reduce((sum, r) => sum + Number(r.score), 0) / scored.length
            ).toFixed(2),
          )
        : null;

    return {
      sr: idx + 1,
      id: loc.id.toString(),
      name: loc.name || `Washroom #${loc.id}`,
      zone: loc.location_types?.name || "—",
      totalCleanings: locReviews.length,
      completedCleanings: completed.length,
      avgScore,
      status:
        completed.length > 0
          ? "Cleaned"
          : locReviews.length > 0
          ? "In Progress"
          : "Not Cleaned",
      lastCleanedAt: locReviews[0]?.created_at || null,
    };
  });

  const cleanedCount = rows.filter((r) => r.completedCleanings > 0).length;
  const notCleanedCount = rows.filter((r) => r.totalCleanings === 0).length;
  const allScored = rows.filter((r) => r.avgScore !== null);
  const overallAvgScore =
    allScored.length > 0
      ? Number(
          (
            allScored.reduce((sum, r) => sum + r.avgScore, 0) / allScored.length
          ).toFixed(2),
        )
      : null;

  return {
    companyName: company.name || `Organization #${companyId}`,
    companyId: company.id.toString(),
    startDate: startStr,
    endDate: endStr,
    summary: {
      totalWashrooms: rows.length,
      cleanedWashrooms: cleanedCount,
      notCleanedWashrooms: notCleanedCount,
      overallAvgScore,
    },
    rows,
  };
}

/**
 * Generates the portal-identical All Washrooms Report payload and PDF buffer
 * using reportController.getWashroomReport + Integrations/reportFileGenerator.js.
 */
async function buildPortalWashroomReport({ companyId, startDate, endDate }) {
  const startStr = startDate || getIstDateString();
  const endStr = endDate || startStr;

  let statusCode = 200;
  let rawBody = null;

  const mockReq = {
    query: {
      company_id: String(companyId),
      start_date: startStr,
      end_date: endStr,
    },
    user: {
      id: 0,
      role_id: 1, // Superadmin context so all company washrooms are included
      company_id: BigInt(companyId),
    },
  };

  const mockRes = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      rawBody = payload;
      return payload;
    },
  };

  await getWashroomReport(mockReq, mockRes);

  if (statusCode >= 400 || !rawBody || rawBody.status === "error") {
    throw new Error(
      rawBody?.message || `Failed to generate washroom report for company #${companyId}`,
    );
  }

  const meta = rawBody.metadata || {};
  const rows = Array.isArray(rawBody.data) ? rawBody.data : [];

  const pdfBuffer = await buildReportFileBuffer({
    reportKey: "washroom_report",
    format: "pdf",
    rawBody,
    contextMeta: {
      companyId: String(companyId),
      companyName: meta.organization || `Organization #${companyId}`,
      reportTitle: meta.report_type || "All Washrooms Report",
      startDate: startStr,
      endDate: endStr,
    },
  });

  const cleanedWashrooms = rows.filter((w) => Number(w.completed || 0) > 0).length;
  const notCleanedWashrooms = rows.filter(
    (w) => Number(w.total_cleanings || 0) === 0,
  ).length;

  return {
    companyId: String(companyId),
    companyName: meta.organization || `Organization #${companyId}`,
    startDate: startStr,
    endDate: endStr,
    summary: {
      totalWashrooms: meta.total_washrooms ?? rows.length,
      cleanedWashrooms,
      notCleanedWashrooms,
      overallAvgScore:
        meta.avg_rating !== undefined && meta.avg_rating !== null && Number(meta.avg_rating) > 0
          ? Number(meta.avg_rating)
          : null,
    },
    pdfBuffer,
  };
}

function createMailTransporter() {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) {
    throw new Error("SMTP_USER and SMTP_PASS must be configured in .env");
  }

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT || 465),
    secure: process.env.SMTP_SECURE !== "false",
    auth: { user, pass },
  });
}

/**
 * Generates the All Washrooms Report PDF for a company and emails it to all assigned admins.
 */
export async function sendWashroomReportEmail({
  companyId = Number(process.env.REPORT_CRON_COMPANY_ID || 93),
  startDate = null,
  endDate = null,
  overrideEmails = null,
} = {}) {
  const report = await buildPortalWashroomReport({
    companyId,
    startDate,
    endDate,
  });

  let recipients = [];
  if (Array.isArray(overrideEmails) && overrideEmails.length > 0) {
    recipients = overrideEmails
      .map((e) => String(e || "").trim())
      .filter((e) => e.includes("@"));
  } else {
    const admins = await getCompanyAssignedAdmins(companyId);
    recipients = admins.map((a) => a.email);
  }

  if (recipients.length === 0) {
    return {
      success: false,
      skipped: true,
      companyId: report.companyId,
      companyName: report.companyName,
      message: `No admin email addresses found for company #${companyId}`,
    };
  }

  const pdfBuffer = report.pdfBuffer;
  const transporter = createMailTransporter();
  const filename = `All_Washrooms_Report_Company_${report.companyId}_${report.startDate}.pdf`;

  const info = await transporter.sendMail({
    from: `"SaafAI Reports" <${process.env.SMTP_USER}>`,
    to: recipients.join(", "),
    subject: `[SaafAI] All Washrooms Report — ${report.companyName} (${report.startDate})`,
    html: `
      <div style="font-family: Arial, sans-serif; color: #0f172a; max-width: 600px;">
        <h2 style="margin-bottom: 4px;">All Washrooms Report — ${report.companyName}</h2>
        <p style="color: #475569; margin-top: 0;">Period: <strong>${report.startDate}</strong> to <strong>${report.endDate}</strong></p>
        <table style="border-collapse: collapse; width: 100%; margin: 16px 0;">
          <tr>
            <td style="padding: 10px; border: 1px solid #e2e8f0; background: #f8fafc;"><strong>Total Washrooms:</strong> ${report.summary.totalWashrooms}</td>
            <td style="padding: 10px; border: 1px solid #e2e8f0; background: #f0fdf4; color: #166534;"><strong>Cleaned:</strong> ${report.summary.cleanedWashrooms}</td>
          </tr>
          <tr>
            <td style="padding: 10px; border: 1px solid #e2e8f0; background: #fef2f2; color: #991b1b;"><strong>Not Cleaned:</strong> ${report.summary.notCleanedWashrooms}</td>
            <td style="padding: 10px; border: 1px solid #e2e8f0; background: #eff6ff; color: #1e40af;"><strong>Avg AI Score:</strong> ${report.summary.overallAvgScore !== null ? `${report.summary.overallAvgScore}/10` : "N/A"}</td>
          </tr>
        </table>
        <p style="font-size: 13px; color: #475569;">Please find the detailed washroom report PDF attached.</p>
      </div>
    `,
    attachments: [
      {
        filename,
        content: pdfBuffer,
        contentType: "application/pdf",
      },
    ],
  });

  return {
    success: true,
    companyId: report.companyId,
    companyName: report.companyName,
    startDate: report.startDate,
    endDate: report.endDate,
    washroomCount: report.summary.totalWashrooms,
    recipients,
    messageId: info.messageId,
  };
}
