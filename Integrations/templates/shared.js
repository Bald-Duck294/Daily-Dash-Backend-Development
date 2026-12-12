import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import axios from "axios";
import sharp from "sharp";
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

const remoteLogoCache = new Map();
let _pendingPdfBranding = null;

export const setPendingPdfBranding = (branding) => {
  _pendingPdfBranding = branding || null;
};

/**
 * Fetches a company logo URL (or local path / data URI), flattens transparency
 * onto white, and converts to PNG with its natural aspect ratio for jsPDF.
 */
export const loadRemoteLogoForPdf = async (url) => {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (remoteLogoCache.has(trimmed)) return remoteLogoCache.get(trimmed);
  try {
    let rawBuf = null;
    if (/^https?:\/\//i.test(trimmed)) {
      const res = await axios.get(trimmed, {
        responseType: "arraybuffer",
        timeout: 5000,
      });
      rawBuf = Buffer.from(res.data);
    } else if (trimmed.startsWith("data:image/")) {
      const b64 = trimmed.split(",")[1];
      if (b64) rawBuf = Buffer.from(b64, "base64");
    } else {
      const localPath = path.isAbsolute(trimmed)
        ? trimmed
        : path.resolve(process.cwd(), trimmed.replace(/^\/+/, ""));
      if (fs.existsSync(localPath)) {
        rawBuf = fs.readFileSync(localPath);
      }
    }
    if (!rawBuf) {
      remoteLogoCache.set(trimmed, null);
      return null;
    }

    const img = sharp(rawBuf);
    const meta = await img.metadata();
    const pngBuf = await img
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .png()
      .toBuffer();
    const aspectRatio =
      meta.width && meta.height ? meta.width / meta.height : 1;
    const entry = {
      dataUri: `data:image/png;base64,${pngBuf.toString("base64")}`,
      imgType: "PNG",
      aspectRatio,
    };
    remoteLogoCache.set(trimmed, entry);
    return entry;
  } catch (err) {
    console.warn("[SAHAJ] Could not load company logo:", err?.message || err);
    remoteLogoCache.set(trimmed, null);
    return null;
  }
};

const drawSaafAiTextLogo = (doc, rightX, topY = 13) => {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);

  const iWidth = doc.getTextWidth("I");
  const aWidth = doc.getTextWidth("A");
  const saafWidth = doc.getTextWidth("Saaf");

  doc.setTextColor(6, 182, 212);
  doc.text("I", rightX - iWidth, topY);

  doc.setTextColor(79, 70, 229);
  doc.text("A", rightX - iWidth - aWidth, topY);

  doc.setTextColor(15, 23, 42);
  doc.text("Saaf", rightX - iWidth - aWidth - saafWidth, topY);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text("HYGIENE INTELLIGENCE PLATFORM", rightX, topY + 4.2, {
    align: "right",
  });
};

export const applyHeaderAndFooterToAllPages = (
  doc,
  { reportTitle = "Report", organization = "", companyLogo = null } = {},
) => {
  const pageCount = doc.internal.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.width;
  const pageHeight = doc.internal.pageSize.height;
  const generatedLabel = `Generated on ${new Date().toLocaleString("en-IN")}`;

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);

    // Clear header & footer strips cleanly so legacy per-report headers/footers never overlap
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pageWidth, 22, "F");
    doc.rect(0, pageHeight - 15, pageWidth, 15, "F");

    if (companyLogo?.dataUri) {
      try {
        const logoH = 15;
        const logoW = Math.min(
          34,
          Math.max(14, logoH * (companyLogo.aspectRatio || 1)),
        );
        doc.addImage(
          companyLogo.dataUri,
          companyLogo.imgType || "PNG",
          14,
          4.5,
          logoW,
          logoH,
          undefined,
          "FAST",
        );
      } catch (e) {
        console.warn("[SAHAJ] Could not embed company logo in PDF:", e);
      }
    }

    doc.setFontSize(18);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(30, 58, 138);
    doc.text(String(reportTitle || "Report"), pageWidth / 2, 13, {
      align: "center",
    });

    if (organization) {
      doc.setFontSize(8.5);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(100, 116, 139);
      doc.text(String(organization), pageWidth / 2, 18, { align: "center" });
    }

    drawSaafAiTextLogo(doc, pageWidth - 14, 13);

    doc.setDrawColor(30, 58, 138);
    doc.setLineWidth(0.5);
    doc.line(14, 21.5, pageWidth - 14, 21.5);

    // Footer (every page)
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(14, pageHeight - 14.5, pageWidth - 14, pageHeight - 14.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(generatedLabel, 14, pageHeight - 9);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth / 2, pageHeight - 9, {
      align: "center",
    });

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      "Powered by SaafAI Hygiene Intelligence Platform",
      pageWidth - 14,
      pageHeight - 9,
      { align: "right" },
    );
  }
};

/**
 * Converts a jsPDF document into a Node.js Buffer, applying unified SaafAI + company branding if set.
 */
export const pdfToBuffer = (doc) => {
  if (_pendingPdfBranding) {
    applyHeaderAndFooterToAllPages(doc, _pendingPdfBranding);
  }
  return Buffer.from(doc.output("arraybuffer"));
};

/**
 * Converts a SheetJS workbook into a Node.js XLSX Buffer.
 */
export const workbookToBuffer = (wb) =>
  XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

/**
 * Legacy no-op placeholders kept for template import compatibility;
 * unified company + SaafAI branding is applied in pdfToBuffer().
 */
export const addLogosToHeader = () => {};

export const addLogosToAllPages = () => {};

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
    organization_logo:
      rawMeta.organization_logo || contextMeta.companyLogoUrl || null,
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
