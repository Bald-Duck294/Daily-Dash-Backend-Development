import {
  jsPDF,
  autoTable,
  XLSX,
  pdfToBuffer,
  workbookToBuffer,
} from "./shared.js";

export const exportNotCleanedWashroomsToPDF = (data = [], metadata = {}) => {
  const reportTitle =
    metadata?.dynamic_report_name ||
    metadata?.report_type ||
    "Not Cleaned Washrooms Report";
  const doc = new jsPDF("l", "mm", "a4");
  const pageWidth = doc.internal.pageSize.getWidth();
  const availableWidth = pageWidth - 28;

  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 58, 138);
  doc.text(reportTitle, 14, 15);

  doc.setDrawColor(30, 58, 138);
  doc.setLineWidth(0.5);
  doc.line(14, 18, pageWidth - 14, 18);

  const startDate = metadata?.date_range?.start || "N/A";
  const endDate = metadata?.date_range?.end || "N/A";
  const dateRangeStr =
    startDate === endDate ? startDate : `${startDate} to ${endDate}`;

  const generatedStr = new Date(
    metadata?.generated_on || Date.now(),
  ).toLocaleString("en-IN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  autoTable(doc, {
    head: [["Organization", "Date Range", "Report Type", "Generated On"]],
    body: [
      [
        metadata?.organization || "N/A",
        dateRangeStr,
        reportTitle,
        generatedStr,
      ],
    ],
    startY: 23,
    tableWidth: availableWidth,
    theme: "grid",
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [51, 65, 85],
      fontStyle: "bold",
      fontSize: 9,
      halign: "center",
    },
    bodyStyles: {
      fontSize: 9,
      textColor: [30, 41, 59],
      halign: "center",
      cellPadding: 3,
    },
    margin: { left: 14, right: 14 },
  });

  let currentY = doc.lastAutoTable.finalY + 3;

  const rows = Array.isArray(data) ? data : [];
  const totalWashrooms = metadata?.total_washrooms ?? rows.length;
  const cleanedWashrooms = metadata?.cleaned_washrooms ?? 0;
  const notCleanedCount = metadata?.not_cleaned_count ?? rows.length;
  const coveragePct = metadata?.coverage_percentage ?? 0;

  autoTable(doc, {
    head: [
      [
        "Total Washrooms",
        "Cleaned Washrooms",
        "Not Cleaned Washrooms",
        "Cleaning Coverage",
      ],
    ],
    body: [
      [
        `${totalWashrooms} Washrooms`,
        `${cleanedWashrooms} Washrooms`,
        `${notCleanedCount} Washrooms`,
        `${coveragePct}%`,
      ],
    ],
    startY: currentY,
    tableWidth: availableWidth,
    theme: "grid",
    headStyles: {
      fillColor: [225, 29, 72],
      textColor: 255,
      fontStyle: "bold",
      fontSize: 9,
      halign: "center",
    },
    bodyStyles: {
      fontSize: 9,
      textColor: [30, 41, 59],
      halign: "center",
      cellPadding: 3,
      fontStyle: "bold",
      fillColor: [255, 241, 242],
    },
    margin: { left: 14, right: 14 },
  });

  currentY = doc.lastAutoTable.finalY + 6;

  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(51, 65, 85);
  doc.text(`Uncleaned Washrooms (${rows.length})`, 14, currentY);
  currentY += 3;

  const formatLastCleaned = (dt) => {
    if (!dt) return "Never Cleaned";
    return new Date(dt).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  };

  const tableBody = rows.map((row, idx) => [
    idx + 1,
    row.name || "Unknown",
    row.zone || "N/A",
    row.assigned_cleaners || "Unassigned",
    row.cleaner_phones || "N/A",
    formatLastCleaned(row.last_cleaned_on),
    row.days_since_cleaned !== null && row.days_since_cleaned !== undefined
      ? `${row.days_since_cleaned} ${row.days_since_cleaned === 1 ? "day" : "days"}`
      : "Never",
    "NOT CLEANED",
  ]);

  autoTable(doc, {
    head: [
      [
        "#",
        "Washroom Name",
        "Zone",
        "Assigned Cleaner(s)",
        "Cleaner Phone",
        "Last Cleaned On",
        "Days Since Cleaned",
        "Status",
      ],
    ],
    body:
      tableBody.length > 0
        ? tableBody
        : [
            [
              "-",
              "All accessible washrooms were cleaned in this period.",
              "",
              "",
              "",
              "",
              "",
              "-",
            ],
          ],
    startY: currentY,
    tableWidth: availableWidth,
    theme: "grid",
    headStyles: {
      fillColor: [15, 36, 71],
      textColor: 255,
      fontStyle: "bold",
      fontSize: 8.5,
      halign: "center",
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [30, 41, 59],
      cellPadding: 2.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 10 },
      1: { halign: "left", cellWidth: 55 },
      2: { halign: "center", cellWidth: 28 },
      3: { halign: "left", cellWidth: 46 },
      4: { halign: "center", cellWidth: 32 },
      5: { halign: "center", cellWidth: 42 },
      6: { halign: "center", cellWidth: 28 },
      7: {
        halign: "center",
        cellWidth: 28,
        fontStyle: "bold",
        textColor: [190, 18, 60],
      },
    },
    margin: { left: 14, right: 14 },
  });

  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `Page ${i} of ${pageCount} | ${metadata?.organization || "SaafAI"} | ${reportTitle}`,
      pageWidth / 2,
      doc.internal.pageSize.getHeight() - 8,
      { align: "center" },
    );
  }

  return pdfToBuffer(doc);
};

export const exportNotCleanedWashroomsToExcel = (data = [], metadata = {}) => {
  const wb = XLSX.utils.book_new();
  const rows = Array.isArray(data) ? data : [];
  const reportTitle =
    metadata?.dynamic_report_name ||
    metadata?.report_type ||
    "Not Cleaned Washrooms Report";
  const startDate = metadata?.date_range?.start || "N/A";
  const endDate = metadata?.date_range?.end || "N/A";
  const dateRangeStr =
    startDate === endDate ? startDate : `${startDate} to ${endDate}`;

  const wsData = [];
  wsData.push([
    `${reportTitle.toUpperCase()} — ${metadata?.organization || "SaafAI"}`,
  ]);
  wsData.push([
    `Date Range: ${dateRangeStr} | Generated: ${new Date(metadata?.generated_on || Date.now()).toLocaleString("en-IN")}`,
  ]);
  wsData.push([
    `Total Washrooms: ${metadata?.total_washrooms ?? rows.length}`,
    "",
    `Cleaned: ${metadata?.cleaned_washrooms ?? 0}`,
    "",
    `Not Cleaned: ${metadata?.not_cleaned_count ?? rows.length}`,
    "",
    `Coverage: ${metadata?.coverage_percentage ?? 0}%`,
    "",
    "",
  ]);
  wsData.push([]);
  wsData.push([
    "Sr No",
    "Washroom Name",
    "Zone",
    "Address",
    "Assigned Cleaner(s)",
    "Cleaner Phone",
    "Last Cleaned On",
    "Days Since Cleaned",
    "Status",
  ]);

  rows.forEach((row, idx) => {
    wsData.push([
      idx + 1,
      row.name || "Unknown",
      row.zone || "N/A",
      row.address || "N/A",
      row.assigned_cleaners || "Unassigned",
      row.cleaner_phones || "N/A",
      row.last_cleaned_on
        ? new Date(row.last_cleaned_on).toLocaleString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
          })
        : "Never Cleaned",
      row.days_since_cleaned !== null && row.days_since_cleaned !== undefined
        ? row.days_since_cleaned
        : "Never",
      "NOT CLEANED",
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(wsData);
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 8 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 8 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 1 } },
    { s: { r: 2, c: 2 }, e: { r: 2, c: 3 } },
    { s: { r: 2, c: 4 }, e: { r: 2, c: 5 } },
    { s: { r: 2, c: 6 }, e: { r: 2, c: 8 } },
  ];

  const thinBorder = {
    top: { style: "thin", color: { rgb: "CBD5E1" } },
    bottom: { style: "thin", color: { rgb: "CBD5E1" } },
    left: { style: "thin", color: { rgb: "CBD5E1" } },
    right: { style: "thin", color: { rgb: "CBD5E1" } },
  };

  if (ws["A1"]) {
    ws["A1"].s = {
      font: { bold: true, sz: 14, color: { rgb: "FFFFFF" }, name: "Calibri" },
      fill: { fgColor: { rgb: "0F2447" } },
      alignment: { horizontal: "left", vertical: "center" },
    };
  }
  if (ws["A2"]) {
    ws["A2"].s = {
      font: { italic: true, sz: 10, color: { rgb: "334155" }, name: "Calibri" },
      fill: { fgColor: { rgb: "F1F5F9" } },
      alignment: { horizontal: "left", vertical: "center" },
    };
  }

  for (let c = 0; c <= 8; c++) {
    const cellRef = XLSX.utils.encode_cell({ r: 2, c });
    if (!ws[cellRef]) ws[cellRef] = { t: "s", v: "" };
    const isNotCleaned = c === 4 || c === 5;
    ws[cellRef].s = {
      font: {
        bold: true,
        sz: 10,
        color: { rgb: isNotCleaned ? "BE123C" : "0F2447" },
        name: "Calibri",
      },
      fill: { fgColor: { rgb: isNotCleaned ? "FFF1F2" : "EFF6FF" } },
      border: thinBorder,
      alignment: { horizontal: "center", vertical: "center" },
    };
  }

  for (let c = 0; c <= 8; c++) {
    const cellRef = XLSX.utils.encode_cell({ r: 4, c });
    if (ws[cellRef]) {
      ws[cellRef].s = {
        font: { bold: true, sz: 10, color: { rgb: "FFFFFF" }, name: "Calibri" },
        fill: { fgColor: { rgb: "0F2447" } },
        border: thinBorder,
        alignment: { horizontal: "center", vertical: "center" },
      };
    }
  }

  for (let r = 5; r < wsData.length; r++) {
    const isEven = (r - 5) % 2 === 1;
    for (let c = 0; c <= 8; c++) {
      const cellRef = XLSX.utils.encode_cell({ r, c });
      if (ws[cellRef]) {
        const isStatus = c === 8;
        ws[cellRef].s = {
          font: {
            sz: 10,
            bold: isStatus || c === 1,
            color: { rgb: isStatus ? "BE123C" : "1E293B" },
            name: "Calibri",
          },
          fill: {
            fgColor: {
              rgb: isStatus ? "FFE4E6" : isEven ? "F8FAFC" : "FFFFFF",
            },
          },
          border: thinBorder,
          alignment: {
            horizontal:
              c === 0 || c === 5 || c === 7 || c === 8 ? "center" : "left",
            vertical: "center",
          },
        };
      }
    }
  }

  ws["!cols"] = [
    { wch: 8 },
    { wch: 32 },
    { wch: 18 },
    { wch: 28 },
    { wch: 26 },
    { wch: 18 },
    { wch: 22 },
    { wch: 18 },
    { wch: 15 },
  ];
  ws["!rows"] = [
    { hpt: 28 },
    { hpt: 20 },
    { hpt: 22 },
    { hpt: 10 },
    { hpt: 24 },
  ];

  XLSX.utils.book_append_sheet(wb, ws, "Not Cleaned Washrooms");
  return workbookToBuffer(wb);
};
