import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";

const formatHeader = (key) =>
  String(key)
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

const formatCellValue = (val) => {
  if (val === null || val === undefined) return "";
  if (val instanceof Date) return val.toISOString();
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
};

const collectColumns = (rows) => {
  const seen = new Set();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) seen.add(key);
    }
  }
  return Array.from(seen);
};

/**
 * Generates an in-memory UTF-8 CSV Buffer with BOM.
 */
export const generateCsvBuffer = (rows) => {
  const columns = collectColumns(rows);
  const escapeCsv = (val) => {
    const str = formatCellValue(val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    columns.map((c) => escapeCsv(formatHeader(c))).join(","),
    ...rows.map((row) =>
      columns.map((col) => escapeCsv(row[col])).join(","),
    ),
  ];

  return Buffer.from(`\uFEFF${lines.join("\r\n")}`, "utf8");
};

/**
 * Generates an in-memory XLSX Buffer using ExcelJS.
 */
export const generateXlsxBuffer = async ({
  rows,
  title,
  companyName,
  dateRangeLabel,
}) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Safai AI Portal";
  workbook.created = new Date();

  const sheetName = String(title || "Report")
    .replace(/[\\/*?:[\]]/g, "")
    .slice(0, 31);
  const sheet = workbook.addWorksheet(sheetName || "Report");

  const columns = collectColumns(rows);

  // Title banner
  sheet.addRow([`${title} — ${companyName || "Safai Portal"}`]);
  sheet.getRow(1).font = { bold: true, size: 13 };
  sheet.addRow([`Period: ${dateRangeLabel}`]);
  sheet.getRow(2).font = { italic: true, size: 10, color: { argb: "FF475569" } };
  sheet.addRow([]);

  // Header row
  const headerRow = sheet.addRow(columns.map(formatHeader));
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF0F172A" },
    };
    cell.alignment = { vertical: "middle", horizontal: "left" };
  });
  headerRow.height = 22;

  // Data rows
  for (const row of rows) {
    const values = columns.map((col) => {
      const val = row[col];
      return typeof val === "number" ? val : formatCellValue(val);
    });
    sheet.addRow(values);
  }

  // Auto-fit columns (capped for readability)
  columns.forEach((col, idx) => {
    const column = sheet.getColumn(idx + 1);
    let maxLen = formatHeader(col).length;
    for (const row of rows.slice(0, 100)) {
      const len = formatCellValue(row[col]).length;
      if (len > maxLen) maxLen = len;
    }
    column.width = Math.min(Math.max(maxLen + 4, 12), 42);
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
};

/**
 * Generates an in-memory PDF Buffer using PDFKit.
 */
export const generatePdfBuffer = async ({
  rows,
  title,
  companyName,
  dateRangeLabel,
}) => {
  const allColumns = collectColumns(rows);
  // Keep PDF table legible by limiting to the first 10 columns if very wide
  const columns = allColumns.slice(0, 10);
  const isLandscape = columns.length > 5;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      layout: isLandscape ? "landscape" : "portrait",
      margin: 36,
      bufferPages: true,
    });

    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const startX = doc.page.margins.left;

    // Header
    doc
      .fontSize(16)
      .font("Helvetica-Bold")
      .fillColor("#0f172a")
      .text(title || "Report", startX, doc.y);

    doc
      .fontSize(9.5)
      .font("Helvetica")
      .fillColor("#475569")
      .text(
        `${companyName || "Safai Portal"}  |  Period: ${dateRangeLabel}  |  Records: ${rows.length}`,
      );

    doc.moveDown(0.8);

    if (columns.length === 0) {
      doc.fontSize(11).fillColor("#64748b").text("No data available.");
      doc.end();
      return;
    }

    const colWidth = pageWidth / columns.length;
    const headerHeight = 24;
    const rowHeight = 20;

    const drawTableHeader = (y) => {
      doc.save();
      doc.rect(startX, y, pageWidth, headerHeight).fill("#0f172a");
      doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(7.5);
      columns.forEach((col, i) => {
        doc.text(formatHeader(col), startX + i * colWidth + 4, y + 7, {
          width: colWidth - 8,
          height: headerHeight - 8,
          ellipsis: true,
          lineBreak: false,
        });
      });
      doc.restore();
      return y + headerHeight;
    };

    let currentY = drawTableHeader(doc.y);
    const maxY = doc.page.height - doc.page.margins.bottom - 24;

    rows.forEach((row, rowIdx) => {
      if (currentY + rowHeight > maxY) {
        doc.addPage();
        currentY = drawTableHeader(doc.page.margins.top);
      }

      if (rowIdx % 2 === 1) {
        doc.save();
        doc.rect(startX, currentY, pageWidth, rowHeight).fill("#f8fafc");
        doc.restore();
      }

      doc.fillColor("#1e293b").font("Helvetica").fontSize(7.5);
      columns.forEach((col, i) => {
        const text = formatCellValue(row[col]);
        doc.text(text, startX + i * colWidth + 4, currentY + 6, {
          width: colWidth - 8,
          height: rowHeight - 6,
          ellipsis: true,
          lineBreak: false,
        });
      });

      doc
        .moveTo(startX, currentY + rowHeight)
        .lineTo(startX + pageWidth, currentY + rowHeight)
        .strokeColor("#e2e8f0")
        .lineWidth(0.5)
        .stroke();

      currentY += rowHeight;
    });

    // Page footers
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc
        .fontSize(8)
        .fillColor("#94a3b8")
        .text(
          `Generated by Safai Portal  •  Page ${i + 1} of ${range.count}`,
          startX,
          doc.page.height - doc.page.margins.bottom + 6,
          { width: pageWidth, align: "center" },
        );
    }

    doc.end();
  });
};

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
  csv: {
    ext: "csv",
    mimeType: "text/csv",
  },
};

export const buildReportFileBuffer = async ({
  format,
  rows,
  title,
  companyName,
  dateRangeLabel,
}) => {
  if (format === "csv") {
    return generateCsvBuffer(rows);
  }
  if (format === "xlsx") {
    return generateXlsxBuffer({ rows, title, companyName, dateRangeLabel });
  }
  return generatePdfBuffer({ rows, title, companyName, dateRangeLabel });
};
