import { renderPortalReportBuffer } from "./templates/index.js";

export const FORMAT_META = {
  pdf: {
    ext: "pdf",
    mimeType: "application/pdf",
  },
  xlsx: {
    ext: "xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
};

/**
 * Generates an in-memory PDF or XLSX Buffer using the portal-identical
 * templates in ./templates/ without flattening the raw reportController payload.
 */
export const buildReportFileBuffer = async ({
  reportKey,
  format,
  rawBody,
  contextMeta,
}) =>
  renderPortalReportBuffer({
    reportKey,
    format,
    rawBody,
    contextMeta,
  });
