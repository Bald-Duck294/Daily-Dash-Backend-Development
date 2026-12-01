import {
  getZoneWiseReport,
  getDailyCleaningReport,
  getWashroomReport,
  getCleanerReport,
  getDetailedCleaningReport,
  getWashroomDailyScoresReport,
  getCleanerPenaltySummaryReport,
  getWashroomPenaltySummaryReport,
  getAttendanceReport,
  getNotCleanedWashroomsReport,
  getSlaThresholdBreachReport,
} from "../controller/reportController.js";

const DEFAULT_FORMATS = ["pdf", "xlsx", "csv"];

const flattenObject = (obj, prefix = "") => {
  const result = {};
  for (const [key, value] of Object.entries(obj || {})) {
    const fullKey = prefix ? `${prefix}_${key}` : key;
    if (value === null || value === undefined) {
      result[fullKey] = "";
    } else if (value instanceof Date) {
      result[fullKey] = value.toISOString();
    } else if (Array.isArray(value)) {
      if (value.length === 0) {
        result[fullKey] = "";
      } else if (typeof value[0] === "object" && value[0] !== null) {
        result[fullKey] = `${value.length} items`;
      } else {
        result[fullKey] = value.join(", ");
      }
    } else if (typeof value === "object") {
      Object.assign(result, flattenObject(value, fullKey));
    } else {
      result[fullKey] = value;
    }
  }
  return result;
};

const defaultRowExtractor = (payload) => {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return rows.map((row) => flattenObject(row));
};

export const SAHAJ_REPORT_CATALOG = [
  {
    reportKey: "zone_wise_report",
    title: "Zone-Wise Report",
    description: "Locations with cleaner activity & hygiene scores by zone",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: false,
    extraFilters: ["type_id", "review_filter"],
    requiresSla: false,
    handler: getZoneWiseReport,
    extractRows: defaultRowExtractor,
  },
  {
    reportKey: "daily_cleaning_report",
    title: "Daily Cleaning",
    description: "All cleaning tasks per location with AI score & duration",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: false,
    extraFilters: ["location_id", "cleaner_id", "status_filter", "type_id"],
    requiresSla: false,
    handler: getDailyCleaningReport,
    extractRows: defaultRowExtractor,
  },
  {
    reportKey: "washroom_report",
    title: "Washroom Report",
    description: "Per-washroom cleaning summary, avg score & trend",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: false,
    extraFilters: ["location_id", "cleaner_id", "status_filter", "type_id"],
    requiresSla: false,
    handler: getWashroomReport,
    extractRows: defaultRowExtractor,
  },
  {
    reportKey: "cleaner_report",
    title: "Cleaner Report",
    description: "Per-cleaner task count, score & duration leaderboard",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: false,
    extraFilters: ["cleaner_id", "location_id", "status_filter"],
    requiresSla: false,
    handler: getCleanerReport,
    extractRows: defaultRowExtractor,
  },
  {
    reportKey: "detailed_cleaning",
    title: "Detailed Cleaning",
    description: "Task-level detail: time, photos & SLA status per task",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: false,
    extraFilters: ["location_id", "cleaner_id", "status_filter", "type_id"],
    requiresSla: false,
    handler: getDetailedCleaningReport,
    extractRows: defaultRowExtractor,
  },
  {
    reportKey: "washroom_daily_scores",
    title: "Daily Hygiene Scores",
    description: "Day-by-day hygiene scores per washroom",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: true,
    extraFilters: ["location_id", "type_id"],
    requiresSla: false,
    handler: getWashroomDailyScoresReport,
    extractRows: defaultRowExtractor,
  },
  {
    reportKey: "cleaner_penalty_summary",
    title: "Penalty Summary",
    description: "SLA penalty totals grouped by cleaner",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: false,
    extraFilters: ["cleaner_id", "location_id"],
    requiresSla: true,
    handler: getCleanerPenaltySummaryReport,
    extractRows: defaultRowExtractor,
  },
  {
    reportKey: "washroom_penalty_summary",
    title: "Washroom Penalties",
    description: "SLA penalty totals grouped by washroom",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: false,
    extraFilters: ["cleaner_id", "location_id"],
    requiresSla: true,
    handler: getWashroomPenaltySummaryReport,
    extractRows: defaultRowExtractor,
  },
  {
    reportKey: "attendance_report",
    title: "Attendance Report",
    description: "Daily P/A matrix for all cleaners with rates",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: true,
    extraFilters: ["cleaner_id", "location_id", "type_id", "status"],
    requiresSla: false,
    handler: getAttendanceReport,
    extractRows: (payload) => {
      const summaries = Array.isArray(payload?.cleaner_summaries)
        ? payload.cleaner_summaries
        : [];
      const rows = summaries.length > 0 ? summaries : payload?.data || [];
      return rows.map((row) => flattenObject(row));
    },
  },
  {
    reportKey: "not_cleaned_washrooms",
    title: "Not Cleaned Today",
    description: "Washrooms with zero cleanings in selected period",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: true,
    extraFilters: ["location_id", "type_id"],
    requiresSla: false,
    handler: getNotCleanedWashroomsReport,
    extractRows: defaultRowExtractor,
  },
  {
    reportKey: "sla_threshold_breach",
    title: "SLA Breach Report",
    description: "Cleaning reviews that scored below SLA threshold",
    formats: DEFAULT_FORMATS,
    defaultFormat: "pdf",
    requiresDateRange: true,
    extraFilters: ["location_id", "type_id", "cleaner_id"],
    requiresSla: false,
    handler: getSlaThresholdBreachReport,
    extractRows: defaultRowExtractor,
  },
];

export const REPORT_BY_KEY = new Map(
  SAHAJ_REPORT_CATALOG.map((r) => [r.reportKey, r]),
);

export const serializeReportMeta = (report) => ({
  reportKey: report.reportKey,
  title: report.title.slice(0, 24),
  description: report.description.slice(0, 72),
  formats: report.formats,
  defaultFormat: report.defaultFormat,
  requiresDateRange: report.requiresDateRange,
  extraFilters: report.extraFilters,
});
