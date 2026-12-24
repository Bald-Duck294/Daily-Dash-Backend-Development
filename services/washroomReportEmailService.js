import nodemailer from "nodemailer";
import prisma from "../config/prismaClient.mjs";
import {
  getWashroomReport,
  getCleanerReport,
} from "../controller/reportController.js";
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

async function invokeReportController(controllerFn, { companyId, startStr, endStr }) {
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
      role_id: 1, // Superadmin context so all company washrooms/cleaners are included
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

  await controllerFn(mockReq, mockRes);

  if (statusCode >= 400 || !rawBody || rawBody.status === "error") {
    throw new Error(
      rawBody?.message || `Failed to generate report for company #${companyId}`,
    );
  }

  return rawBody;
}

/**
 * Generates the portal-identical All Washrooms Report & All Cleaners Report PDFs
 * using reportController + Integrations/reportFileGenerator.js.
 */
async function buildPortalWashroomReport({ companyId, startDate, endDate }) {
  const startStr = startDate || getIstDateString();
  const endStr = endDate || startStr;

  const [washroomBody, cleanerBody] = await Promise.all([
    invokeReportController(getWashroomReport, { companyId, startStr, endStr }),
    invokeReportController(getCleanerReport, { companyId, startStr, endStr }),
  ]);

  const meta = washroomBody.metadata || {};
  const rows = Array.isArray(washroomBody.data) ? washroomBody.data : [];
  const cleanerMeta = cleanerBody.metadata || {};
  const cleanerRows = Array.isArray(cleanerBody.data) ? cleanerBody.data : [];

  const companyName =
    meta.organization || cleanerMeta.organization || `Organization #${companyId}`;

  const [pdfBuffer, cleanerPdfBuffer] = await Promise.all([
    buildReportFileBuffer({
      reportKey: "washroom_report",
      format: "pdf",
      rawBody: washroomBody,
      contextMeta: {
        companyId: String(companyId),
        companyName,
        reportTitle: meta.report_type || "All Washrooms Report",
        startDate: startStr,
        endDate: endStr,
      },
    }),
    buildReportFileBuffer({
      reportKey: "cleaner_report",
      format: "pdf",
      rawBody: cleanerBody,
      contextMeta: {
        companyId: String(companyId),
        companyName,
        reportTitle: cleanerMeta.report_type || "All Cleaners Report",
        startDate: startStr,
        endDate: endStr,
      },
    }),
  ]);

  const cleanedWashrooms = rows.filter(
    (w) => Number(w.completed_cleanings ?? w.completed ?? 0) > 0,
  ).length;
  const notCleanedWashrooms = rows.filter(
    (w) => Number(w.total_cleanings || 0) === 0,
  ).length;
  const activeCleaners = cleanerRows.filter(
    (c) => Number(c.total_cleanings || 0) > 0,
  ).length;

  return {
    companyId: String(companyId),
    companyName,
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
      totalCleaners: cleanerMeta.total_cleaners ?? cleanerRows.length,
      activeCleaners,
      totalCleaningsCompleted:
        cleanerMeta.total_cleanings_completed ??
        cleanerRows.reduce((s, c) => s + Number(c.completed || 0), 0),
    },
    pdfBuffer,
    cleanerPdfBuffer,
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

  const transporter = createMailTransporter();
  const washroomFilename = `All_Washrooms_Report_Company_${report.companyId}_${report.startDate}.pdf`;
  const cleanerFilename = `All_Cleaners_Report_Company_${report.companyId}_${report.startDate}.pdf`;
  const fromEmail = process.env.SMTP_FROM || process.env.SMTP_USER;

  const scoreVal = report.summary.overallAvgScore;
  const scoreDisplay = scoreVal !== null ? Number(scoreVal).toFixed(1) : "–";
  const scoreColor =
    scoreVal === null
      ? "#475569"
      : scoreVal >= 9.0
      ? "#00797A"
      : scoreVal >= 7.0
      ? "#1D4ED8"
      : scoreVal >= 5.0
      ? "#B45309"
      : "#B91C1C";
  const scoreLabel =
    scoreVal === null
      ? "No inspection"
      : scoreVal >= 9.0
      ? "Excellent"
      : scoreVal >= 7.0
      ? "Good"
      : scoreVal >= 5.0
      ? "Average"
      : "Poor";

  const periodText =
    report.startDate === report.endDate
      ? report.startDate
      : `${report.startDate} to ${report.endDate}`;

  const attachments = [
    {
      filename: washroomFilename,
      content: report.pdfBuffer,
      contentType: "application/pdf",
    },
    {
      filename: cleanerFilename,
      content: report.cleanerPdfBuffer,
      contentType: "application/pdf",
    },
  ];

  const plainText = [
    `SaafAI — AI-Powered Hygiene Intelligence Platform`,
    `Daily Hygiene & Cleaner Reports — ${report.companyName} (${periodText})`,
    ``,
    `Washroom Summary:`,
    `- Total Washrooms: ${report.summary.totalWashrooms}`,
    `- Cleaned Today: ${report.summary.cleanedWashrooms}`,
    `- Not Cleaned: ${report.summary.notCleanedWashrooms}`,
    `- SaafAI Hygiene Score: ${scoreDisplay} / 10 (${scoreLabel})`,
    ``,
    `Cleaner Activity:`,
    `- Total Cleaners: ${report.summary.totalCleaners}`,
    `- Active Today: ${report.summary.activeCleaners}`,
    `- Completed Tasks: ${report.summary.totalCleaningsCompleted}`,
    ``,
    `Attached PDFs: ${washroomFilename}, ${cleanerFilename}`,
  ].join("\n");

  const info = await transporter.sendMail({
    from: `"SaafAI Reports" <${fromEmail}>`,
    replyTo: fromEmail,
    to: recipients.join(", "),
    subject: `SaafAI Daily Hygiene & Cleaner Reports — ${report.companyName} (${report.startDate})`,
    text: plainText,
    html: `
      <div style="margin:0;padding:24px 12px;background-color:#F8FAFC;font-family:'Plus Jakarta Sans','Segoe UI',Arial,sans-serif;color:#2D3436;">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:620px;margin:0 auto;background-color:#FFFFFF;border:1px solid #E5E7EB;border-radius:20px;overflow:hidden;">
          <!-- Signature gradient top bar -->
          <tr>
            <td style="height:4px;background:linear-gradient(90deg,#6C5CE7 0%,#00D2D3 100%);font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- Header / Wordmark -->
          <tr>
            <td style="padding:24px 28px 16px 28px;border-bottom:1px solid #E5E7EB;">
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td style="vertical-align:middle;">
                    <div style="font-size:26px;font-weight:800;letter-spacing:-0.02em;line-height:1.1;color:#2D3436;">
                      Saaf<span style="color:#6C5CE7;">AI</span>
                    </div>
                    <div style="margin-top:4px;font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#475569;">
                      AI-Powered Hygiene Intelligence Platform
                    </div>
                  </td>
                  <td style="text-align:right;vertical-align:middle;">
                    <span style="display:inline-block;padding:6px 14px;border-radius:999px;background-color:#F8FAFC;border:1px solid #E5E7EB;font-size:12px;font-weight:600;color:#5B4BD6;">
                      ${periodText}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Title -->
          <tr>
            <td style="padding:24px 28px 12px 28px;">
              <h1 style="margin:0 0 6px 0;font-size:22px;font-weight:700;line-height:28px;color:#2D3436;">
                Daily Hygiene &amp; Cleaner Reports
              </h1>
              <p style="margin:0 0 4px 0;font-size:15px;line-height:22px;color:#475569;">
                ${report.companyName}
              </p>
              <p style="margin:0;font-size:14px;line-height:20px;color:#475569;">
                Please find your verified hygiene snapshot for <strong>${periodText}</strong> below, with both detailed PDF reports attached.
              </p>
            </td>
          </tr>

          <!-- KPI Cards -->
          <tr>
            <td style="padding:12px 28px 8px 28px;">
              <div style="font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#475569;margin-bottom:10px;">
                Washroom Summary
              </div>
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td width="49%" style="padding:14px;background-color:#F8FAFC;border:1px solid #E5E7EB;border-radius:12px;vertical-align:top;">
                    <div style="font-size:12px;font-weight:600;color:#475569;">Total Washrooms</div>
                    <div style="font-size:24px;font-weight:800;color:#2D3436;margin-top:4px;">${report.summary.totalWashrooms}</div>
                  </td>
                  <td width="2%">&nbsp;</td>
                  <td width="49%" style="padding:14px;background-color:#F8FAFC;border:1px solid #E5E7EB;border-radius:12px;vertical-align:top;">
                    <div style="font-size:12px;font-weight:600;color:#475569;">Cleaned Today</div>
                    <div style="font-size:24px;font-weight:800;color:#00797A;margin-top:4px;">${report.summary.cleanedWashrooms}</div>
                  </td>
                </tr>
                <tr><td colspan="3" style="height:8px;font-size:0;line-height:0;">&nbsp;</td></tr>
                <tr>
                  <td width="49%" style="padding:14px;background-color:#F8FAFC;border:1px solid #E5E7EB;border-radius:12px;vertical-align:top;">
                    <div style="font-size:12px;font-weight:600;color:#475569;">Not Cleaned</div>
                    <div style="font-size:24px;font-weight:800;color:#B91C1C;margin-top:4px;">${report.summary.notCleanedWashrooms}</div>
                  </td>
                  <td width="2%">&nbsp;</td>
                  <td width="49%" style="padding:14px;background-color:#F8FAFC;border:1px solid #E5E7EB;border-radius:12px;vertical-align:top;">
                    <div style="font-size:12px;font-weight:600;color:#475569;">SaafAI Hygiene Score</div>
                    <div style="font-size:24px;font-weight:800;color:${scoreColor};margin-top:4px;">
                      ${scoreDisplay}<span style="font-size:13px;font-weight:600;color:#475569;"> / 10 &middot; ${scoreLabel}</span>
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Cleaner Summary -->
          <tr>
            <td style="padding:14px 28px 8px 28px;">
              <div style="font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#475569;margin-bottom:10px;">
                Cleaner Activity
              </div>
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#F8FAFC;border:1px solid #E5E7EB;border-radius:12px;">
                <tr>
                  <td width="33%" style="padding:14px;text-align:center;border-right:1px solid #E5E7EB;">
                    <div style="font-size:12px;font-weight:600;color:#475569;">Total Cleaners</div>
                    <div style="font-size:20px;font-weight:800;color:#2D3436;margin-top:4px;">${report.summary.totalCleaners}</div>
                  </td>
                  <td width="33%" style="padding:14px;text-align:center;border-right:1px solid #E5E7EB;">
                    <div style="font-size:12px;font-weight:600;color:#475569;">Active Today</div>
                    <div style="font-size:20px;font-weight:800;color:#5B4BD6;margin-top:4px;">${report.summary.activeCleaners}</div>
                  </td>
                  <td width="34%" style="padding:14px;text-align:center;">
                    <div style="font-size:12px;font-weight:600;color:#475569;">Completed Tasks</div>
                    <div style="font-size:20px;font-weight:800;color:#00797A;margin-top:4px;">${report.summary.totalCleaningsCompleted}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Attachments Callout -->
          <tr>
            <td style="padding:16px 28px 24px 28px;">
              <div style="padding:14px 16px;border-radius:12px;border:1px solid #E5E7EB;background-color:#FFFFFF;">
                <div style="font-size:13px;font-weight:700;color:#2D3436;margin-bottom:6px;">Attached PDF Reports</div>
                <div style="font-size:13px;line-height:20px;color:#475569;">
                  1. <strong>${washroomFilename}</strong><br />
                  2. <strong>${cleanerFilename}</strong>
                </div>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:16px 28px;background-color:#F8FAFC;border-top:1px solid #E5E7EB;font-size:12px;line-height:18px;color:#475569;text-align:center;">
              <strong>SaafAI</strong>, a brand of Clean Tech AI Pvt Ltd &middot; AI-Powered Hygiene Intelligence Platform.
            </td>
          </tr>
        </table>
      </div>
    `,
    attachments,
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
