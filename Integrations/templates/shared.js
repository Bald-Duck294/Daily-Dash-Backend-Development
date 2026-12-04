import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import XLSX from "xlsx-js-style";

export { jsPDF, autoTable, XLSX };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ASSET_SEARCH_DIRS = [
  path.resolve(__dirname, "../assets"),
  path.resolve(__dirname, "../../../daily-dash/public"),
];

const MIME_BY_EXT = {
  ".png": { imgType: "PNG", mime: "image/png" },
  ".jpg": { imgType: "JPEG", mime: "image/jpeg" },
  ".jpeg": { imgType: "JPEG", mime: "image/jpeg" },
};

const logoCache = new Map();

/**
 * Loads a logo from disk as a base64 data URI for Node.js jsPDF.
 * Returns { dataUri, imgType } or null if not found.
 */
export const loadLogoBase64 = (fileName) => {
  if (logoCache.has(fileName)) return logoCache.get(fileName);

  for (const dir of ASSET_SEARCH_DIRS) {
    const candidate = path.join(dir, fileName);
    try {
      if (fs.existsSync(candidate)) {
        const ext = path.extname(fileName).toLowerCase();
        const meta = MIME_BY_EXT[ext] || { imgType: "PNG", mime: "image/png" };
        const base64 = fs.readFileSync(candidate).toString("base64");
        const entry = {
          dataUri: `data:${meta.mime};base64,${base64}`,
          imgType: meta.imgType,
        };
        logoCache.set(fileName, entry);
        return entry;
      }
    } catch {
      // Ignore unreadable asset and try next candidate
    }
  }

  logoCache.set(fileName, null);
  return null;
};

/**
 * Converts a jsPDF document into a Node.js Buffer.
 */
export const pdfToBuffer = (doc) => Buffer.from(doc.output("arraybuffer"));

/**
 * Converts a SheetJS workbook into a Node.js XLSX Buffer.
 */
export const workbookToBuffer = (wb) =>
  XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

/**
 * Adds NMC and SaafAI logos to the top-right PDF header using disk base64 assets.
 */
export const addLogosToHeader = (doc, pageWidth = 297) => {
  const logoHeight = 12;
  const logoWidth = 12;
  const topMargin = 8;
  const rightMargin = 14;
  const spacing = 5;

  try {
    const nmcLogoX = pageWidth - rightMargin - logoWidth;
    const safaiLogoX = nmcLogoX - logoWidth - spacing;

    const nmcLogo = loadLogoBase64("nmc_logo.png");
    if (nmcLogo) {
      doc.addImage(
        nmcLogo.dataUri,
        nmcLogo.imgType,
        nmcLogoX,
        topMargin,
        logoWidth,
        logoHeight,
      );
    }

    const safaiLogo =
      loadLogoBase64("safai_logo.jpeg") ||
      loadLogoBase64("user_feedback_saafAI_logo.jpeg");
    if (safaiLogo) {
      doc.addImage(
        safaiLogo.dataUri,
        safaiLogo.imgType,
        safaiLogoX,
        topMargin,
        logoWidth,
        logoHeight,
      );
    }
  } catch (error) {
    console.error("[SAHAJ] Error adding logos to PDF header:", error);
  }
};

export const addLogosToAllPages = (doc) => {
  const pageCount = doc.internal.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.width;
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    addLogosToHeader(doc, pageWidth);
  }
};

export const formatScore = (score) => {
  if (!score && score !== 0) return "N/A";
  const rounded = Math.round(score * 10) / 10;
  return rounded % 1 === 0 ? rounded.toString() : rounded.toFixed(1);
};

export const formatDuration = (minutes) => {
  if (!minutes || minutes < 0) return "N/A";
  if (minutes < 60) return `${minutes} min`;

  const hours = Math.floor(minutes / 60);
  const remainingMins = minutes % 60;
  if (remainingMins === 0) {
    return `${hours} hr${hours !== 1 ? "s" : ""}`;
  }
  return `${hours} hr${hours !== 1 ? "s" : ""} ${remainingMins} min`;
};

export const getTaskInfo = (task) => {
  const startTime = new Date(task.task_start_time);
  const endTime = task.task_end_time
    ? new Date(task.task_end_time)
    : new Date();

  const durationMs = endTime - startTime;
  const durationMinutes = Math.floor(durationMs / (1000 * 60));
  const durationHours = durationMinutes / 60;

  if (task.status === "ongoing" && durationHours > 36) {
    return {
      status: "OVERDUE",
      duration: null,
      durationDisplay: "Overdue",
      isOverdue: true,
    };
  }

  if (task.status === "ongoing" && durationHours >= 2 && durationHours <= 36) {
    return {
      status: "INCOMPLETE",
      duration: durationMinutes,
      durationDisplay: formatDuration(durationMinutes),
      isIncomplete: true,
    };
  }

  return {
    status: String(task.status || "UNKNOWN").toUpperCase(),
    duration: durationMinutes,
    durationDisplay: formatDuration(durationMinutes),
    isOverdue: false,
    isIncomplete: false,
  };
};

export const createImageLinksText = (images) => {
  if (!images || images.length === 0) return "No images";
  return images.map((_, idx) => `Img${idx + 1}`).join(", ");
};

export const formatViolDate = (dateVal) => {
  if (!dateVal) return "-";
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return String(dateVal);
    return d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return String(dateVal);
  }
};

export const formatReportDateOnly = (dateVal) => {
  if (!dateVal) return "-";
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return String(dateVal);
    return d.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return String(dateVal);
  }
};

export const drawIndustrialHeaderTitle = (
  doc,
  titleText,
  subtitleText,
  docCategory = "INDUSTRIAL SLA AUDIT REPORT",
) => {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(titleText, 14, 15);

  const titleWidth = doc.getTextWidth(titleText);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.7);
  doc.line(14, 16.8, 14 + titleWidth, 16.8);

  if (subtitleText) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(subtitleText, 14, 21.5);
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(docCategory.toUpperCase(), 283, 14, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.5);
  doc.setTextColor(148, 163, 184);
  doc.text("CONFIDENTIAL  |  OFFICIAL COMPLIANCE RECORD", 283, 18, {
    align: "right",
  });
};

export const drawPdfKpiCard = (
  doc,
  x,
  y,
  width,
  height,
  title,
  value,
  subtext,
  bgColor,
  borderColor,
  titleColor,
  valColor,
) => {
  doc.setFillColor(...bgColor);
  doc.setDrawColor(...borderColor);
  doc.setLineWidth(0.3);
  doc.roundedRect(x, y, width, height, 2, 2, "FD");

  doc.setFontSize(7);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...titleColor);
  doc.text(title.toUpperCase(), x + 3.5, y + 4.5);

  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...valColor);
  doc.text(value, x + 3.5, y + 10);

  if (subtext) {
    doc.setFontSize(6.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(100, 116, 139);
    doc.text(subtext, x + 3.5, y + 14);
  }
};

export const drawPdfBottomSummary = (
  doc,
  finalY,
  gross,
  waived,
  pending,
  approved,
  title,
  approvedLabel,
) => {
  const pageWidth = doc.internal.pageSize.width;
  let y = finalY + 4;
  if (y + 22 > doc.internal.pageSize.height - 12) {
    doc.addPage();
    y = 16;
  }

  const boxWidth = pageWidth - 28;
  const boxHeight = 17;

  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(16, 185, 129);
  doc.setLineWidth(0.5);
  doc.roundedRect(14, y, boxWidth, boxHeight, 2.5, 2.5, "FD");

  doc.setFontSize(8);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text(title.toUpperCase(), 18, y + 5.5);

  doc.setFontSize(7.5);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Gross Imposed: Rs. ${Number(gross || 0).toFixed(2)}    |    Waived / Reversed: Rs. ${Number(waived || 0).toFixed(2)}    |    Pending Review: Rs. ${Number(pending || 0).toFixed(2)}`,
    18,
    y + 11.5,
  );

  const badgeWidth = 74;
  const badgeHeight = 13;
  const badgeX = 14 + boxWidth - badgeWidth - 2;
  const badgeY = y + 2;

  doc.setFillColor(5, 150, 105);
  doc.roundedRect(badgeX, badgeY, badgeWidth, badgeHeight, 2, 2, "F");

  doc.setFontSize(6.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(209, 250, 229);
  doc.text(approvedLabel.toUpperCase(), badgeX + badgeWidth / 2, badgeY + 4.5, {
    align: "center",
  });

  doc.setFontSize(10.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(255, 255, 255);
  doc.text(
    `Rs. ${Number(approved || 0).toFixed(2)}`,
    badgeX + badgeWidth / 2,
    badgeY + 10.5,
    { align: "center" },
  );
};

/**
 * Normalizes raw reportController payload + integration context into
 * the exact (data, metadata) pair expected by ExportUtils templates.
 */
export const buildPortalPayload = (reportKey, rawBody, contextMeta = {}) => {
  const rawMeta = rawBody?.metadata || {};
  const todayStr = new Date().toISOString().split("T")[0];
  const fallbackRange = {
    start: contextMeta.startDate || rawMeta.date_range?.start || todayStr,
    end: contextMeta.endDate || rawMeta.date_range?.end || todayStr,
  };

  const reportType =
    rawMeta.report_type || contextMeta.reportTitle || "Report";

  const metadata = {
    ...rawMeta,
    organization:
      rawMeta.organization || contextMeta.companyName || "Safai Portal",
    zone:
      rawMeta.zone ||
      contextMeta.zoneLabel ||
      "All Zones",
    location_name: rawMeta.location_name || contextMeta.locationLabel,
    cleaner_name: rawMeta.cleaner_name || contextMeta.cleanerLabel,
    date_range: rawMeta.date_range || fallbackRange,
    generated_on: rawMeta.generated_on || new Date().toISOString(),
    report_type: reportType,
    dynamic_report_name: rawMeta.dynamic_report_name || reportType,
    date_columns: rawMeta.date_columns || rawBody?.date_columns,
    matrix: rawBody?.matrix,
    cleaner_summaries: rawBody?.cleaner_summaries,
    daily_records: rawBody?.data,
    summary: rawBody?.summary,
  };

  const data =
    reportKey === "attendance_report"
      ? rawBody?.matrix || rawBody?.data || []
      : Array.isArray(rawBody?.data)
        ? rawBody.data
        : [];

  return { data, metadata };
};
