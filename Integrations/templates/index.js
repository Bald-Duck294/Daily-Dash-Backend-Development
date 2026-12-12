import {
  buildPortalPayload,
  loadRemoteLogoForPdf,
  setPendingPdfBranding,
} from "./shared.js";
import {
  exportDailyTaskToPDF,
  exportDailyTaskToExcel,
} from "./dailyCleaningReport.js";
import {
  exportZoneWiseToPDF,
  exportZoneWiseToExcel,
} from "./zoneWiseReport.js";
import {
  exportWashroomReportToPDF,
  exportWashroomReportToExcel,
} from "./washroomReport.js";
import {
  exportCleanerReportToPDF,
  exportCleanerReportToExcel,
} from "./cleanerReport.js";
import {
  exportDetailedCleaningToPDF,
  exportDetailedCleaningToExcel,
} from "./detailedCleaningReport.js";
import {
  exportHygieneTrendToPDF,
  exportHygieneTrendToExcel,
} from "./washroomDailyScores.js";
import {
  exportAttendanceReportToPDF,
  exportAttendanceReportToExcel,
} from "./attendanceReport.js";
import {
  exportNotCleanedWashroomsToPDF,
  exportNotCleanedWashroomsToExcel,
} from "./notCleanedWashrooms.js";
import {
  exportSlaThresholdBreachToPDF,
  exportSlaThresholdBreachToExcel,
} from "./slaThresholdBreach.js";
import {
  exportCleanerPenaltySummaryToPDF,
  exportCleanerPenaltySummaryToExcel,
} from "./cleanerPenaltySummary.js";
import {
  exportWashroomPenaltySummaryToPDF,
  exportWashroomPenaltySummaryToExcel,
} from "./washroomPenaltySummary.js";

export const TEMPLATE_EXPORTERS = {
  daily_cleaning_report: {
    pdf: exportDailyTaskToPDF,
    xlsx: exportDailyTaskToExcel,
  },
  zone_wise_report: {
    pdf: exportZoneWiseToPDF,
    xlsx: exportZoneWiseToExcel,
  },
  washroom_report: {
    pdf: exportWashroomReportToPDF,
    xlsx: exportWashroomReportToExcel,
  },
  cleaner_report: {
    pdf: exportCleanerReportToPDF,
    xlsx: exportCleanerReportToExcel,
  },
  detailed_cleaning: {
    pdf: exportDetailedCleaningToPDF,
    xlsx: exportDetailedCleaningToExcel,
  },
  washroom_daily_scores: {
    pdf: exportHygieneTrendToPDF,
    xlsx: exportHygieneTrendToExcel,
  },
  attendance_report: {
    pdf: exportAttendanceReportToPDF,
    xlsx: exportAttendanceReportToExcel,
  },
  not_cleaned_washrooms: {
    pdf: exportNotCleanedWashroomsToPDF,
    xlsx: exportNotCleanedWashroomsToExcel,
  },
  sla_threshold_breach: {
    pdf: exportSlaThresholdBreachToPDF,
    xlsx: exportSlaThresholdBreachToExcel,
  },
  cleaner_penalty_summary: {
    pdf: exportCleanerPenaltySummaryToPDF,
    xlsx: exportCleanerPenaltySummaryToExcel,
  },
  washroom_penalty_summary: {
    pdf: exportWashroomPenaltySummaryToPDF,
    xlsx: exportWashroomPenaltySummaryToExcel,
  },
};

export const renderPortalReportBuffer = async ({
  reportKey,
  format,
  rawBody,
  contextMeta,
}) => {
  const exporters = TEMPLATE_EXPORTERS[reportKey];
  if (!exporters) {
    throw new Error(`No portal template exporter registered for '${reportKey}'`);
  }
  const exporter = exporters[format];
  if (!exporter) {
    throw new Error(`Unsupported format '${format}' for report '${reportKey}'`);
  }
  const { data, metadata } = buildPortalPayload(reportKey, rawBody, contextMeta);

  if (format === "pdf") {
    const companyLogo = metadata.organization_logo
      ? await loadRemoteLogoForPdf(metadata.organization_logo)
      : null;
    setPendingPdfBranding({
      reportTitle: metadata.report_type || contextMeta?.reportTitle || "Report",
      organization: metadata.organization || contextMeta?.companyName || "",
      companyLogo,
    });
  }

  try {
    return exporter(data, metadata);
  } finally {
    setPendingPdfBranding(null);
  }
};
