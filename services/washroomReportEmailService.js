import PDFDocument from "pdfkit";
import nodemailer from "nodemailer";
import prisma from "../config/prismaClient.mjs";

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
 * Renders the All Washrooms Report as an in-memory PDF Buffer using PDFKit.
 */
export function generateWashroomReportPdfBuffer(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 36, bufferPages: true });
    const chunks = [];

    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageWidth = doc.page.width - 72;

    // Header Banner
    doc.rect(36, 36, pageWidth, 68).fill("#0f172a");
    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(16)
      .text("ALL WASHROOMS REPORT", 50, 48);
    doc
      .fillColor("#cbd5e1")
      .font("Helvetica")
      .fontSize(10)
      .text(
        `${report.companyName} (ID: #${report.companyId})   |   Period: ${report.startDate} to ${report.endDate}`,
        50,
        70,
      );
    doc
      .fillColor("#94a3b8")
      .fontSize(8)
      .text(`Generated: ${formatIstDateTime(new Date())} IST`, 50, 86);

    // KPI Summary Cards
    const kpiTop = 120;
    const gap = 10;
    const cardW = (pageWidth - gap * 3) / 4;
    const kpis = [
      { label: "TOTAL WASHROOMS", value: String(report.summary.totalWashrooms), color: "#1e293b" },
      { label: "CLEANED", value: String(report.summary.cleanedWashrooms), color: "#059669" },
      { label: "NOT CLEANED", value: String(report.summary.notCleanedWashrooms), color: "#dc2626" },
      {
        label: "AVG AI SCORE",
        value:
          report.summary.overallAvgScore !== null
            ? `${report.summary.overallAvgScore} / 10`
            : "N/A",
        color: "#2563eb",
      },
    ];

    kpis.forEach((kpi, i) => {
      const x = 36 + i * (cardW + gap);
      doc.roundedRect(x, kpiTop, cardW, 52, 6).fillAndStroke("#f8fafc", "#e2e8f0");
      doc
        .fillColor("#64748b")
        .font("Helvetica-Bold")
        .fontSize(7.5)
        .text(kpi.label, x + 10, kpiTop + 10, { width: cardW - 20 });
      doc
        .fillColor(kpi.color)
        .font("Helvetica-Bold")
        .fontSize(15)
        .text(kpi.value, x + 10, kpiTop + 26, { width: cardW - 20 });
    });

    // Table Header
    let y = 190;
    const cols = [
      { label: "#", x: 40, w: 24 },
      { label: "WASHROOM NAME", x: 66, w: 165 },
      { label: "ZONE", x: 234, w: 85 },
      { label: "CLEANINGS", x: 322, w: 58 },
      { label: "AVG SCORE", x: 382, w: 58 },
      { label: "STATUS", x: 442, w: 58 },
      { label: "LAST ACTIVITY", x: 502, w: 56 },
    ];

    const drawTableHeader = (topY) => {
      doc.rect(36, topY, pageWidth, 24).fill("#1e293b");
      doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(7.5);
      for (const col of cols) {
        doc.text(col.label, col.x, topY + 8, { width: col.w, ellipsis: true });
      }
      return topY + 24;
    };

    y = drawTableHeader(y);

    for (let i = 0; i < report.rows.length; i++) {
      const row = report.rows[i];
      if (y > doc.page.height - 60) {
        doc.addPage();
        y = drawTableHeader(36);
      }

      const rowBg = i % 2 === 0 ? "#ffffff" : "#f8fafc";
      doc.rect(36, y, pageWidth, 22).fill(rowBg);
      doc
        .moveTo(36, y + 22)
        .lineTo(36 + pageWidth, y + 22)
        .strokeColor("#e2e8f0")
        .lineWidth(0.5)
        .stroke();

      doc.fillColor("#0f172a").font("Helvetica").fontSize(8);
      doc.text(String(row.sr), cols[0].x, y + 7, { width: cols[0].w });
      doc.font("Helvetica-Bold").text(row.name, cols[1].x, y + 7, { width: cols[1].w, ellipsis: true });
      doc.font("Helvetica").fillColor("#475569").text(row.zone, cols[2].x, y + 7, { width: cols[2].w, ellipsis: true });
      doc.fillColor("#0f172a").text(`${row.completedCleanings}/${row.totalCleanings}`, cols[3].x, y + 7, { width: cols[3].w });
      doc.text(row.avgScore !== null ? `${row.avgScore}/10` : "—", cols[4].x, y + 7, { width: cols[4].w });

      const statusColor =
        row.status === "Cleaned"
          ? "#059669"
          : row.status === "In Progress"
          ? "#d97706"
          : "#dc2626";
      doc.fillColor(statusColor).font("Helvetica-Bold").text(row.status, cols[5].x, y + 7, { width: cols[5].w });

      const shortTime = row.lastCleanedAt
        ? new Date(row.lastCleanedAt).toLocaleTimeString("en-IN", {
            timeZone: "Asia/Kolkata",
            hour: "2-digit",
            minute: "2-digit",
          })
        : "—";
      doc.fillColor("#64748b").font("Helvetica").text(shortTime, cols[6].x, y + 7, { width: cols[6].w });

      y += 22;
    }

    doc.end();
  });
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
  const report = await getAllWashroomsReportData({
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

  const pdfBuffer = await generateWashroomReportPdfBuffer(report);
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
