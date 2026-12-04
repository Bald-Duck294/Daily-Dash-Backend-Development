import {
  jsPDF,
  autoTable,
  XLSX,
  pdfToBuffer,
  workbookToBuffer,
} from "./shared.js";

const getCleanerDateRangeDisplay = (metadata = {}) => {
  const startDate = metadata?.date_range?.start;
  const endDate = metadata?.date_range?.end;

  const formatDate = (dateStr) => {
    if (!dateStr || dateStr === "Beginning" || dateStr === "Now")
      return dateStr;
    try {
      return new Date(dateStr).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    } catch {
      return dateStr;
    }
  };

  if (
    (!startDate || startDate === "Beginning") &&
    (!endDate || endDate === "Now")
  ) {
    return new Date().toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }
  if (
    startDate &&
    startDate !== "Beginning" &&
    (!endDate || endDate === "Now")
  ) {
    return `${formatDate(startDate)} to ${new Date().toLocaleDateString(
      "en-IN",
      { day: "2-digit", month: "short", year: "numeric" },
    )}`;
  }
  if (startDate && endDate && startDate !== "Beginning" && endDate !== "Now") {
    const formattedStart = formatDate(startDate);
    const formattedEnd = formatDate(endDate);
    return formattedStart === formattedEnd
      ? formattedStart
      : `${formattedStart} to ${formattedEnd}`;
  }
  if ((!startDate || startDate === "Beginning") && endDate && endDate !== "Now") {
    return `Beginning to ${formatDate(endDate)}`;
  }
  return "Date Range Not Specified";
};

export const exportCleanerReportToPDF = (data = [], metadata = {}) => {
  const doc = new jsPDF("l", "mm", "a4");
  const reportTitle =
    metadata.dynamic_report_name || metadata.report_type || "Cleaner Report";
  const isSingleCleaner = metadata.is_single_cleaner;

  const totalOngoing = data.reduce(
    (sum, cleaner) => sum + (cleaner.ongoing || 0),
    0,
  );
  const dateRangeDisplay = getCleanerDateRangeDisplay(metadata);

  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 58, 138);
  doc.text(reportTitle, 14, 15);

  doc.setDrawColor(30, 58, 138);
  doc.setLineWidth(0.5);
  doc.line(14, 18, 283, 18);

  let currentY = 25;

  if (isSingleCleaner) {
    autoTable(doc, {
      head: [
        ["Organization", "Cleaner Name", "Phone", "Date Range", "Generated On"],
      ],
      body: [
        [
          metadata.organization || "N/A",
          metadata.cleaner_name || "N/A",
          metadata.cleaner_phone || "N/A",
          dateRangeDisplay,
          new Date(metadata.generated_on || Date.now()).toLocaleString(
            "en-IN",
            {
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              hour12: true,
            },
          ),
        ],
      ],
      startY: currentY,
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
        halign: "left",
        cellPadding: 3,
      },
      columnStyles: {
        0: { halign: "left", cellWidth: 30 },
        1: { halign: "left", cellWidth: 35 },
        2: { halign: "center", cellWidth: 25 },
        3: { halign: "center", cellWidth: 35 },
        4: { halign: "center", cellWidth: 40 },
      },
      margin: { left: 14, right: 14 },
    });
  } else {
    const singleWashroomName = metadata?.location_name || null;
    autoTable(doc, {
      head: [
        singleWashroomName
          ? ["Organization", "Washroom", "Report Type", "Date Range", "Generated On"]
          : ["Organization", "Report Type", "Date Range", "Generated On"],
      ],
      body: [
        singleWashroomName
          ? [
              metadata.organization || "N/A",
              singleWashroomName,
              reportTitle,
              dateRangeDisplay,
              new Date(metadata.generated_on || Date.now()).toLocaleString(
                "en-IN",
                {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: true,
                },
              ),
            ]
          : [
              metadata.organization || "N/A",
              reportTitle,
              dateRangeDisplay,
              new Date(metadata.generated_on || Date.now()).toLocaleString(
                "en-IN",
                {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: true,
                },
              ),
            ],
      ],
      startY: currentY,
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
  }

  currentY = doc.lastAutoTable.finalY + 3;

  if (isSingleCleaner) {
    autoTable(doc, {
      head: [
        [
          "Total Cleanings",
          "Completed",
          "Ongoing",
          "Avg Score",
          "Avg Duration (min)",
        ],
      ],
      body: [
        [
          metadata.total_cleanings || 0,
          metadata.completed || 0,
          metadata.ongoing || 0,
          typeof metadata.avg_ai_score === "number"
            ? metadata.avg_ai_score.toFixed(2)
            : metadata.avg_ai_score || "N/A",
          metadata.avg_duration || 0,
        ],
      ],
      startY: currentY,
      theme: "grid",
      headStyles: {
        fillColor: [16, 185, 129],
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
        fillColor: [236, 253, 245],
      },
      margin: { left: 14, right: 14 },
    });

    currentY = doc.lastAutoTable.finalY + 8;

    const tableData = data.map((record, index) => [
      index + 1,
      record.date || "N/A",
      record.washroom_name || "N/A",
      record.zone_type || "N/A",
      record.time || "N/A",
      record.status === "Incomplete" ? "N/A" : record.duration,
      record.rating
        ? typeof record.rating === "number"
          ? record.rating.toFixed(1)
          : record.rating
        : "N/A",
      record.status ? record.status.toUpperCase() : "N/A",
    ]);

    autoTable(doc, {
      head: [
        [
          "#",
          "Date",
          "Washroom",
          "Zone",
          "Time",
          "Duration (min)",
          "Score",
          "Status",
        ],
      ],
      body: tableData,
      startY: currentY,
      theme: "grid",
      headStyles: {
        fillColor: [37, 99, 235],
        textColor: 255,
        fontStyle: "bold",
        fontSize: 8,
        halign: "center",
      },
      bodyStyles: {
        fontSize: 7,
        textColor: 50,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { halign: "center", cellWidth: 8 },
        5: { halign: "center" },
        6: { halign: "center" },
        7: { halign: "center", fontStyle: "bold" },
      },
      margin: { left: 14, right: 14 },
    });
  } else {
    autoTable(doc, {
      head: [["Total Cleaners", "Total Task", "Completed", "Ongoing"]],
      body: [
        [
          metadata.total_cleaners || data.length || 0,
          data.reduce((sum, c) => sum + (Number(c.total_cleanings) || 0), 0),
          metadata.total_cleanings_completed || 0,
          totalOngoing,
        ],
      ],
      startY: currentY,
      theme: "grid",
      headStyles: {
        fillColor: [16, 185, 129],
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
        fillColor: [236, 253, 245],
      },
      margin: { left: 14, right: 14 },
    });

    currentY = doc.lastAutoTable.finalY + 8;

    const singleWashroomName = metadata?.location_name || null;

    const tableData = data.map((cleaner, index) => {
      const baseCols = [index + 1, cleaner.cleaner_name || "N/A"];
      if (!singleWashroomName) {
        baseCols.push(
          cleaner.location_name ||
            (cleaner.assigned_washrooms && cleaner.assigned_washrooms.length > 0
              ? cleaner.assigned_washrooms.map((w) => w.name).join(", ")
              : "N/A"),
        );
      }
      baseCols.push(
        cleaner.total_cleanings || 0,
        cleaner.completed || 0,
        cleaner.ongoing || 0,
        cleaner.incomplete || 0,
        cleaner?.avg_ai_score || "N/A",
        cleaner?.avg_duration || 0,
        cleaner.last_activity
          ? new Date(cleaner.last_activity).toLocaleString("en-IN", {
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
              hour12: true,
            })
          : "N/A",
      );
      return baseCols;
    });

    const tableHead = singleWashroomName
      ? [
          "#",
          "Cleaner Name",
          "Total Tasks",
          "Completed",
          "Ongoing",
          "Incomplete",
          "Avg Score",
          "Duration (min)",
          "Last Activity",
        ]
      : [
          "#",
          "Cleaner Name",
          "Location",
          "Total Tasks",
          "Completed",
          "Ongoing",
          "Incomplete",
          "Avg Score",
          "Duration (min)",
          "Last Activity",
        ];

    const colStyles = singleWashroomName
      ? {
          0: { halign: "center", cellWidth: 8 },
          2: { halign: "center" },
          3: { halign: "center" },
          4: { halign: "center" },
          5: { halign: "center", fontStyle: "bold" },
          6: { halign: "center" },
        }
      : {
          0: { halign: "center", cellWidth: 8 },
          3: { halign: "center" },
          4: { halign: "center" },
          5: { halign: "center" },
          6: { halign: "center", fontStyle: "bold" },
          7: { halign: "center" },
        };

    autoTable(doc, {
      head: [tableHead],
      body: tableData,
      startY: currentY,
      theme: "grid",
      headStyles: {
        fillColor: [37, 99, 235],
        textColor: 255,
        fontStyle: "bold",
        fontSize: 8,
        halign: "center",
      },
      bodyStyles: {
        fontSize: 7,
        textColor: 50,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: colStyles,
      margin: { left: 14, right: 14 },
    });
  }

  const pageCount = doc.internal.getNumberOfPages();
  doc.setFontSize(8);
  doc.setTextColor(100);
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.text(
      `Page ${i} of ${pageCount}`,
      doc.internal.pageSize.width / 2,
      doc.internal.pageSize.height - 10,
      { align: "center" },
    );
    doc.text(
      `Generated on ${new Date().toLocaleString("en-IN")}`,
      14,
      doc.internal.pageSize.height - 10,
    );
  }

  return pdfToBuffer(doc);
};

export const exportCleanerReportToExcel = (data = [], metadata = {}) => {
  const isSingleCleaner = metadata.is_single_cleaner;
  const reportTitle =
    metadata.dynamic_report_name ||
    metadata.report_type ||
    (isSingleCleaner ? "Cleaner Performance Report" : "All Cleaners Report");

  const colors = {
    titleBg: "F1F5F9",
    titleText: "0F172A",
    titleBorderBottom: "475569",
    subtitleBg: "F8FAFC",
    subtitleText: "475569",
    subtitleBorderBottom: "CBD5E1",
    metaLabelBg: "E2E8F0",
    metaLabelText: "334155",
    metaValBg: "F8FAFC",
    metaValText: "0F172A",
    borderColor: "CBD5E1",
    bannerBg: "E2E8F0",
    bannerText: "1E293B",
    bannerBorderBottom: "475569",
    kpiHeaderBg: "F1F5F9",
    kpiHeaderText: "475569",
    cardValBg: "FFFFFF",
    cardTotalText: "0F172A",
    cardCompletedText: "15803D",
    cardOngoingText: "0369A1",
    cardIncompleteText: "B91C1C",
    cardScoreText: "B45309",
    cardDurationText: "334155",
    tableHeaderBg: "334155",
    tableHeaderText: "FFFFFF",
    rowOddBg: "F8FAFC",
    statusCompletedBg: "DCFCE7",
    statusCompletedText: "15803D",
    statusOverdueBg: "FEE2E2",
    statusOverdueText: "DC2626",
    statusOngoingBg: "EFF6FF",
    statusOngoingText: "1D4ED8",
    statusIncompleteBg: "FEF3C7",
    statusIncompleteText: "B45309",
    scoreHighBg: "DCFCE7",
    scoreHighText: "15803D",
    scoreMidBg: "FEF3C7",
    scoreMidText: "B45309",
    scoreLowBg: "FEE2E2",
    scoreLowText: "DC2626",
    summaryBg: "E2E8F0",
    summaryText: "0F172A",
    summaryBorder: "94A3B8",
  };

  const createCellStyle = (
    bgColor = "FFFFFF",
    textColor = "000000",
    bold = false,
    align = "left",
    sz = 10,
    borderStyle = "thin",
    borderColor = colors.borderColor,
    italic = false,
  ) => ({
    font: { name: "Calibri", bold, italic, color: { rgb: textColor }, sz },
    fill: { fgColor: { rgb: bgColor }, patternType: "solid" },
    alignment: { horizontal: align, vertical: "center", wrapText: true },
    border: {
      left: { style: borderStyle, color: { rgb: borderColor } },
      right: { style: borderStyle, color: { rgb: borderColor } },
      top: { style: borderStyle, color: { rgb: borderColor } },
      bottom: { style: borderStyle, color: { rgb: borderColor } },
    },
  });

  const createKpiCardValStyle = (textColor) => ({
    font: { name: "Calibri", bold: true, sz: 13, color: { rgb: textColor } },
    fill: { fgColor: { rgb: colors.cardValBg }, patternType: "solid" },
    alignment: { horizontal: "center", vertical: "center" },
    border: {
      left: { style: "thin", color: { rgb: colors.borderColor } },
      right: { style: "thin", color: { rgb: colors.borderColor } },
      top: { style: "thin", color: { rgb: colors.borderColor } },
      bottom: { style: "medium", color: { rgb: colors.bannerBorderBottom } },
    },
  });

  const worksheetData = [];
  const styleMap = {};

  const formattedGeneratedOn = new Date(
    metadata.generated_on || Date.now(),
  ).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  const numCols = isSingleCleaner ? 8 : 10;

  const titleRow = Array(numCols).fill("");
  titleRow[0] = reportTitle.toUpperCase();
  worksheetData.push(titleRow);
  for (let c = 0; c < numCols; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}1`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 15,
        color: { rgb: colors.titleText },
      },
      fill: { fgColor: { rgb: colors.titleBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: {
        bottom: { style: "medium", color: { rgb: colors.titleBorderBottom } },
      },
    };
  }

  const subText = isSingleCleaner
    ? `Cleaner Audit Trail & Task History | Generated on: ${formattedGeneratedOn}`
    : `Comprehensive Cleaner Performance & Operational Audit | Generated on: ${formattedGeneratedOn}`;
  const subRow = Array(numCols).fill("");
  subRow[0] = subText;
  worksheetData.push(subRow);
  for (let c = 0; c < numCols; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}2`] = {
      font: {
        name: "Calibri",
        italic: true,
        sz: 9.5,
        color: { rgb: colors.subtitleText },
      },
      fill: { fgColor: { rgb: colors.subtitleBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: {
        bottom: { style: "thin", color: { rgb: colors.subtitleBorderBottom } },
      },
    };
  }

  worksheetData.push([]);

  const dateRangeDisplay = getCleanerDateRangeDisplay(metadata);
  const labelStyle = {
    font: {
      name: "Calibri",
      bold: true,
      sz: 9.5,
      color: { rgb: colors.metaLabelText },
    },
    fill: { fgColor: { rgb: colors.metaLabelBg }, patternType: "solid" },
    alignment: { horizontal: "center", vertical: "center" },
    border: {
      left: { style: "thin", color: { rgb: colors.borderColor } },
      right: { style: "thin", color: { rgb: colors.borderColor } },
      top: { style: "thin", color: { rgb: colors.borderColor } },
      bottom: { style: "thin", color: { rgb: colors.borderColor } },
    },
  };
  const valStyle = {
    font: {
      name: "Calibri",
      bold: true,
      sz: 10,
      color: { rgb: colors.metaValText },
    },
    fill: { fgColor: { rgb: colors.metaValBg }, patternType: "solid" },
    alignment: { horizontal: "left", vertical: "center" },
    border: {
      left: { style: "thin", color: { rgb: colors.borderColor } },
      right: { style: "thin", color: { rgb: colors.borderColor } },
      top: { style: "thin", color: { rgb: colors.borderColor } },
      bottom: { style: "thin", color: { rgb: colors.borderColor } },
    },
  };

  if (isSingleCleaner) {
    worksheetData.push([
      "CLEANER NAME",
      metadata.cleaner_name || "N/A",
      "",
      "DATE RANGE",
      dateRangeDisplay,
      "",
      "REPORT TYPE",
      reportTitle,
    ]);
    const metaRow = worksheetData.length;
    styleMap[`A${metaRow}`] = labelStyle;
    styleMap[`B${metaRow}`] = valStyle;
    styleMap[`C${metaRow}`] = valStyle;
    styleMap[`D${metaRow}`] = labelStyle;
    styleMap[`E${metaRow}`] = valStyle;
    styleMap[`F${metaRow}`] = valStyle;
    styleMap[`G${metaRow}`] = labelStyle;
    styleMap[`H${metaRow}`] = valStyle;
  } else {
    worksheetData.push([
      "ORGANIZATION",
      "",
      metadata.organization || "N/A",
      "",
      "DATE RANGE",
      dateRangeDisplay,
      "",
      "REPORT TYPE",
      reportTitle,
      "",
    ]);
    const metaRow = worksheetData.length;
    styleMap[`A${metaRow}`] = labelStyle;
    styleMap[`B${metaRow}`] = labelStyle;
    styleMap[`C${metaRow}`] = valStyle;
    styleMap[`D${metaRow}`] = valStyle;
    styleMap[`E${metaRow}`] = labelStyle;
    styleMap[`F${metaRow}`] = valStyle;
    styleMap[`G${metaRow}`] = valStyle;
    styleMap[`H${metaRow}`] = labelStyle;
    styleMap[`I${metaRow}`] = valStyle;
    styleMap[`J${metaRow}`] = valStyle;
  }

  worksheetData.push([]);

  const kpiBannerRowData = Array(numCols).fill("");
  kpiBannerRowData[0] = "EXECUTIVE SUMMARY & OPERATIONAL METRICS";
  worksheetData.push(kpiBannerRowData);
  const kpiBannerRow = worksheetData.length;
  for (let c = 0; c < numCols; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}${kpiBannerRow}`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 10.5,
        color: { rgb: colors.bannerText },
      },
      fill: { fgColor: { rgb: colors.bannerBg }, patternType: "solid" },
      alignment: { horizontal: "left", vertical: "center" },
      border: {
        left: { style: "thin", color: { rgb: colors.borderColor } },
        right: { style: "thin", color: { rgb: colors.borderColor } },
        top: { style: "thin", color: { rgb: colors.borderColor } },
        bottom: { style: "medium", color: { rgb: colors.bannerBorderBottom } },
      },
    };
  }

  const kpiHdrStyle = {
    font: {
      name: "Calibri",
      bold: true,
      sz: 9.5,
      color: { rgb: colors.kpiHeaderText },
    },
    fill: { fgColor: { rgb: colors.kpiHeaderBg }, patternType: "solid" },
    alignment: { horizontal: "center", vertical: "center" },
    border: {
      left: { style: "thin", color: { rgb: colors.borderColor } },
      right: { style: "thin", color: { rgb: colors.borderColor } },
      top: { style: "thin", color: { rgb: colors.borderColor } },
      bottom: { style: "thin", color: { rgb: colors.borderColor } },
    },
  };

  const totalCleaners =
    metadata.total_cleaners || (isSingleCleaner ? 1 : data.length);
  const totalTasks =
    metadata.total_tasks ||
    metadata.total_cleanings ||
    data.reduce((sum, c) => sum + (Number(c.total_cleanings) || 0), 0);
  const completedTasks =
    metadata.total_cleanings_completed !== undefined
      ? metadata.total_cleanings_completed
      : metadata.completed !== undefined
        ? metadata.completed
        : data.reduce((sum, c) => sum + (Number(c.completed) || 0), 0);
  const ongoingTasks =
    metadata.total_cleanings_ongoing !== undefined
      ? metadata.total_cleanings_ongoing
      : metadata.ongoing !== undefined
        ? metadata.ongoing
        : data.reduce((sum, c) => sum + (Number(c.ongoing) || 0), 0);
  const incompleteTasks =
    metadata.incomplete !== undefined
      ? metadata.incomplete
      : data.reduce((sum, c) => sum + (Number(c.incomplete) || 0), 0);

  const validScores = data
    .map((c) => (isSingleCleaner ? Number(c.rating) : Number(c.avg_ai_score)))
    .filter((s) => !isNaN(s) && s > 0);
  const avgScore =
    validScores.length > 0
      ? (validScores.reduce((a, b) => a + b, 0) / validScores.length).toFixed(1)
      : metadata.avg_ai_score
        ? Number(metadata.avg_ai_score).toFixed(1)
        : "N/A";

  const validDurations = data
    .map((c) => Number(c.duration || c.avg_duration || 0))
    .filter((d) => !isNaN(d) && d > 0);
  const avgDuration =
    validDurations.length > 0
      ? Math.round(
          validDurations.reduce((a, b) => a + b, 0) / validDurations.length,
        ) + " min"
      : metadata.avg_duration
        ? Math.round(metadata.avg_duration) + " min"
        : "N/A";

  const completionRate =
    totalTasks > 0
      ? ((completedTasks / totalTasks) * 100).toFixed(1) + "%"
      : "0.0%";

  if (isSingleCleaner) {
    worksheetData.push([
      "Total Cleanings",
      "",
      "Completed",
      "Ongoing",
      "Incomplete",
      "Completion Rate",
      "Avg Score",
      "Avg Duration",
    ]);
    const kpiHeaderRow = worksheetData.length;
    for (let c = 0; c < 8; c++) {
      const col = String.fromCharCode(65 + c);
      styleMap[`${col}${kpiHeaderRow}`] = kpiHdrStyle;
    }

    worksheetData.push([
      totalTasks,
      "",
      completedTasks,
      ongoingTasks,
      incompleteTasks,
      completionRate,
      avgScore,
      avgDuration,
    ]);
    const kpiValRow = worksheetData.length;
    styleMap[`A${kpiValRow}`] = createKpiCardValStyle(colors.cardTotalText);
    styleMap[`B${kpiValRow}`] = createKpiCardValStyle(colors.cardTotalText);
    styleMap[`C${kpiValRow}`] = createKpiCardValStyle(colors.cardCompletedText);
    styleMap[`D${kpiValRow}`] = createKpiCardValStyle(colors.cardOngoingText);
    styleMap[`E${kpiValRow}`] = createKpiCardValStyle(
      colors.cardIncompleteText,
    );
    styleMap[`F${kpiValRow}`] = createKpiCardValStyle(colors.cardTotalText);
    styleMap[`G${kpiValRow}`] = createKpiCardValStyle(colors.cardScoreText);
    styleMap[`H${kpiValRow}`] = createKpiCardValStyle(colors.cardDurationText);
  } else {
    worksheetData.push([
      "Total Cleaners",
      "",
      "Total Tasks",
      "",
      "Completed Tasks",
      "",
      "Ongoing Tasks",
      "Incomplete Tasks",
      "Avg Score",
      "",
    ]);
    const kpiHeaderRow = worksheetData.length;
    for (let c = 0; c < 10; c++) {
      const col = String.fromCharCode(65 + c);
      styleMap[`${col}${kpiHeaderRow}`] = kpiHdrStyle;
    }

    worksheetData.push([
      totalCleaners,
      "",
      totalTasks,
      "",
      completedTasks,
      "",
      ongoingTasks,
      incompleteTasks,
      avgScore,
      "",
    ]);
    const kpiValRow = worksheetData.length;
    styleMap[`A${kpiValRow}`] = createKpiCardValStyle(colors.cardTotalText);
    styleMap[`B${kpiValRow}`] = createKpiCardValStyle(colors.cardTotalText);
    styleMap[`C${kpiValRow}`] = createKpiCardValStyle(colors.cardTotalText);
    styleMap[`D${kpiValRow}`] = createKpiCardValStyle(colors.cardTotalText);
    styleMap[`E${kpiValRow}`] = createKpiCardValStyle(colors.cardCompletedText);
    styleMap[`F${kpiValRow}`] = createKpiCardValStyle(colors.cardCompletedText);
    styleMap[`G${kpiValRow}`] = createKpiCardValStyle(colors.cardOngoingText);
    styleMap[`H${kpiValRow}`] = createKpiCardValStyle(
      colors.cardIncompleteText,
    );
    styleMap[`I${kpiValRow}`] = createKpiCardValStyle(colors.cardScoreText);
    styleMap[`J${kpiValRow}`] = createKpiCardValStyle(colors.cardScoreText);
  }

  worksheetData.push([]);

  const tableBannerRowData = Array(numCols).fill("");
  tableBannerRowData[0] = isSingleCleaner
    ? "CLEANING TASK ACTIVITY LOGS & AUDIT TRAIL"
    : "CLEANER PERFORMANCE & ACTIVITY AUDIT TRAIL";
  worksheetData.push(tableBannerRowData);
  const tableBannerRow = worksheetData.length;
  for (let c = 0; c < numCols; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}${tableBannerRow}`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 10.5,
        color: { rgb: colors.bannerText },
      },
      fill: { fgColor: { rgb: colors.bannerBg }, patternType: "solid" },
      alignment: { horizontal: "left", vertical: "center" },
      border: {
        left: { style: "thin", color: { rgb: colors.borderColor } },
        right: { style: "thin", color: { rgb: colors.borderColor } },
        top: { style: "thin", color: { rgb: colors.borderColor } },
        bottom: { style: "medium", color: { rgb: colors.bannerBorderBottom } },
      },
    };
  }

  const tableHeaders = isSingleCleaner
    ? [
        "#",
        "Date",
        "Washroom Name",
        "Zone Type",
        "Time",
        "Duration (min)",
        "Score",
        "Status",
      ]
    : [
        "Sr. No.",
        "Cleaner Name",
        "Location",
        "Total Tasks",
        "Completed",
        "Ongoing",
        "Incomplete",
        "Avg Score",
        "Duration (min)",
        "Last Activity",
      ];
  worksheetData.push(tableHeaders);
  const tableHeaderRowNum = worksheetData.length;
  tableHeaders.forEach((_, colIdx) => {
    const colLetter = String.fromCharCode(65 + colIdx);
    const align =
      (!isSingleCleaner && (colIdx === 1 || colIdx === 2)) ||
      (isSingleCleaner && (colIdx === 2 || colIdx === 3))
        ? "left"
        : "center";
    styleMap[`${colLetter}${tableHeaderRowNum}`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 10,
        color: { rgb: colors.tableHeaderText },
      },
      fill: { fgColor: { rgb: colors.tableHeaderBg }, patternType: "solid" },
      alignment: { horizontal: align, vertical: "center", wrapText: true },
      border: {
        top: { style: "medium", color: { rgb: colors.tableHeaderBg } },
        bottom: { style: "medium", color: { rgb: colors.tableHeaderBg } },
        left: { style: "thin", color: { rgb: colors.borderColor } },
        right: { style: "thin", color: { rgb: colors.borderColor } },
      },
    };
  });

  if (isSingleCleaner) {
    data.forEach((record, idx) => {
      const rowNum = worksheetData.length + 1;
      const scoreNum = parseFloat(record.rating);
      const scoreDisplay = !isNaN(scoreNum)
        ? scoreNum.toFixed(1)
        : record.rating || "N/A";
      const durationDisplay =
        record.status === "Incomplete"
          ? "N/A"
          : record.duration
            ? `${record.duration} min`
            : "0 min";
      const statusStr = record.status ? record.status.toUpperCase() : "N/A";

      const dataRow = [
        idx + 1,
        record.date || "N/A",
        record.washroom_name || "N/A",
        record.zone_type || "N/A",
        record.time || "N/A",
        durationDisplay,
        scoreDisplay,
        statusStr,
      ];
      worksheetData.push(dataRow);

      const baseRowBg = idx % 2 === 0 ? "FFFFFF" : colors.rowOddBg;

      dataRow.forEach((_, colIdx) => {
        const colLetter = String.fromCharCode(65 + colIdx);
        let cellBg = baseRowBg;
        let cellText = "0F172A";
        let isBold = false;
        let align = "center";

        if (colIdx === 2 || colIdx === 3) align = "left";

        if (colIdx === 6 && !isNaN(scoreNum)) {
          isBold = true;
          if (scoreNum >= 8.0) {
            cellBg = colors.scoreHighBg;
            cellText = colors.scoreHighText;
          } else if (scoreNum >= 6.0) {
            cellBg = colors.scoreMidBg;
            cellText = colors.scoreMidText;
          } else {
            cellBg = colors.scoreLowBg;
            cellText = colors.scoreLowText;
          }
        }

        if (colIdx === 7) {
          isBold = true;
          if (statusStr === "COMPLETED") {
            cellBg = colors.statusCompletedBg;
            cellText = colors.statusCompletedText;
          } else if (statusStr === "OVERDUE") {
            cellBg = colors.statusOverdueBg;
            cellText = colors.statusOverdueText;
          } else if (statusStr === "ONGOING") {
            cellBg = colors.statusOngoingBg;
            cellText = colors.statusOngoingText;
          } else {
            cellBg = colors.statusIncompleteBg;
            cellText = colors.statusIncompleteText;
          }
        }

        styleMap[`${colLetter}${rowNum}`] = createCellStyle(
          cellBg,
          cellText,
          isBold,
          align,
          10,
          "thin",
          colors.borderColor,
        );
      });
    });

    const summaryRowNum = worksheetData.length + 1;
    const summaryRow = [
      "",
      "TOTAL",
      `${data.length} Cleanings`,
      "",
      "",
      avgDuration,
      avgScore,
      completionRate,
    ];
    worksheetData.push(summaryRow);
    summaryRow.forEach((_, colIdx) => {
      const colLetter = String.fromCharCode(65 + colIdx);
      const align = colIdx === 1 || colIdx === 2 ? "left" : "center";
      styleMap[`${colLetter}${summaryRowNum}`] = {
        font: {
          name: "Calibri",
          bold: true,
          sz: 10,
          color: { rgb: colors.summaryText },
        },
        fill: { fgColor: { rgb: colors.summaryBg }, patternType: "solid" },
        alignment: { horizontal: align, vertical: "center" },
        border: {
          top: { style: "medium", color: { rgb: colors.summaryBorder } },
          bottom: { style: "double", color: { rgb: colors.summaryBorder } },
          left: { style: "thin", color: { rgb: colors.summaryBorder } },
          right: { style: "thin", color: { rgb: colors.summaryBorder } },
        },
      };
    });
  } else {
    data.forEach((cleaner, idx) => {
      const rowNum = worksheetData.length + 1;
      const scoreNum = parseFloat(cleaner.avg_ai_score);
      const scoreDisplay = !isNaN(scoreNum)
        ? scoreNum.toFixed(1)
        : cleaner.avg_ai_score || "N/A";
      const durationDisplay = cleaner.avg_duration
        ? `${cleaner.avg_duration} min`
        : "0 min";

      let lastActivityStr = "N/A";
      if (cleaner.last_activity) {
        try {
          lastActivityStr = new Date(cleaner.last_activity).toLocaleString(
            "en-IN",
            {
              day: "2-digit",
              month: "short",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              hour12: true,
            },
          );
        } catch {
          lastActivityStr = String(cleaner.last_activity);
        }
      }

      const locName =
        cleaner.location_name ||
        (cleaner.assigned_washrooms && cleaner.assigned_washrooms.length > 0
          ? cleaner.assigned_washrooms.map((w) => w.name).join(", ")
          : "N/A");

      const dataRow = [
        idx + 1,
        cleaner.cleaner_name || "N/A",
        locName,
        cleaner.total_cleanings || 0,
        cleaner.completed || 0,
        cleaner.ongoing || 0,
        cleaner.incomplete || 0,
        scoreDisplay,
        durationDisplay,
        lastActivityStr,
      ];
      worksheetData.push(dataRow);

      const baseRowBg = idx % 2 === 0 ? "FFFFFF" : colors.rowOddBg;

      dataRow.forEach((_, colIdx) => {
        const colLetter = String.fromCharCode(65 + colIdx);
        let cellBg = baseRowBg;
        let cellText = "0F172A";
        let isBold = false;
        let align = "center";

        if (colIdx === 1 || colIdx === 2) align = "left";
        if (colIdx === 1) isBold = true;

        if (colIdx === 5 && cleaner.ongoing > 0) {
          cellBg = colors.statusOngoingBg;
          cellText = colors.statusOngoingText;
          isBold = true;
        }
        if (colIdx === 6 && cleaner.incomplete > 0) {
          cellBg = colors.statusOverdueBg;
          cellText = colors.statusOverdueText;
          isBold = true;
        }
        if (colIdx === 7 && !isNaN(scoreNum)) {
          isBold = true;
          if (scoreNum >= 8.0) {
            cellBg = colors.scoreHighBg;
            cellText = colors.scoreHighText;
          } else if (scoreNum >= 6.0) {
            cellBg = colors.scoreMidBg;
            cellText = colors.scoreMidText;
          } else {
            cellBg = colors.scoreLowBg;
            cellText = colors.scoreLowText;
          }
        }

        styleMap[`${colLetter}${rowNum}`] = createCellStyle(
          cellBg,
          cellText,
          isBold,
          align,
          10,
          "thin",
          colors.borderColor,
        );
      });
    });

    const summaryRowNum = worksheetData.length + 1;
    const summaryRow = [
      "",
      "TOTAL / OVERALL AVERAGES",
      `${data.length} Cleaners`,
      totalTasks,
      completedTasks,
      ongoingTasks,
      incompleteTasks,
      avgScore,
      avgDuration,
      "",
    ];
    worksheetData.push(summaryRow);
    summaryRow.forEach((_, colIdx) => {
      const colLetter = String.fromCharCode(65 + colIdx);
      const align = colIdx === 1 || colIdx === 2 ? "left" : "center";
      styleMap[`${colLetter}${summaryRowNum}`] = {
        font: {
          name: "Calibri",
          bold: true,
          sz: 10,
          color: { rgb: colors.summaryText },
        },
        fill: { fgColor: { rgb: colors.summaryBg }, patternType: "solid" },
        alignment: { horizontal: align, vertical: "center" },
        border: {
          top: { style: "medium", color: { rgb: colors.summaryBorder } },
          bottom: { style: "double", color: { rgb: colors.summaryBorder } },
          left: { style: "thin", color: { rgb: colors.summaryBorder } },
          right: { style: "thin", color: { rgb: colors.summaryBorder } },
        },
      };
    });
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(worksheetData);

  ws["!cols"] = isSingleCleaner
    ? [
        { wch: 8 },
        { wch: 16 },
        { wch: 38 },
        { wch: 18 },
        { wch: 16 },
        { wch: 16 },
        { wch: 15 },
        { wch: 18 },
      ]
    : [
        { wch: 8 },
        { wch: 28 },
        { wch: 38 },
        { wch: 14 },
        { wch: 14 },
        { wch: 14 },
        { wch: 14 },
        { wch: 15 },
        { wch: 16 },
        { wch: 24 },
      ];

  const rowHeights = [
    { hpt: 34 },
    { hpt: 22 },
    { hpt: 12 },
    { hpt: 25 },
    { hpt: 12 },
    { hpt: 24 },
    { hpt: 22 },
    { hpt: 28 },
    { hpt: 12 },
    { hpt: 24 },
    { hpt: 27 },
  ];
  for (let i = 0; i < data.length; i++) {
    rowHeights.push({ hpt: 22 });
  }
  rowHeights.push({ hpt: 26 });
  ws["!rows"] = rowHeights;

  ws["!merges"] = isSingleCleaner
    ? [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 7 } },
        { s: { r: 3, c: 1 }, e: { r: 3, c: 2 } },
        { s: { r: 3, c: 4 }, e: { r: 3, c: 5 } },
        { s: { r: 5, c: 0 }, e: { r: 5, c: 7 } },
        { s: { r: 6, c: 0 }, e: { r: 6, c: 1 } },
        { s: { r: 7, c: 0 }, e: { r: 7, c: 1 } },
        { s: { r: 9, c: 0 }, e: { r: 9, c: 7 } },
      ]
    : [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 9 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 9 } },
        { s: { r: 3, c: 0 }, e: { r: 3, c: 1 } },
        { s: { r: 3, c: 2 }, e: { r: 3, c: 3 } },
        { s: { r: 3, c: 5 }, e: { r: 3, c: 6 } },
        { s: { r: 3, c: 8 }, e: { r: 3, c: 9 } },
        { s: { r: 5, c: 0 }, e: { r: 5, c: 9 } },
        { s: { r: 6, c: 0 }, e: { r: 6, c: 1 } },
        { s: { r: 7, c: 0 }, e: { r: 7, c: 1 } },
        { s: { r: 6, c: 2 }, e: { r: 6, c: 3 } },
        { s: { r: 7, c: 2 }, e: { r: 7, c: 3 } },
        { s: { r: 6, c: 4 }, e: { r: 6, c: 5 } },
        { s: { r: 7, c: 4 }, e: { r: 7, c: 5 } },
        { s: { r: 6, c: 8 }, e: { r: 6, c: 9 } },
        { s: { r: 7, c: 8 }, e: { r: 7, c: 9 } },
        { s: { r: 9, c: 0 }, e: { r: 9, c: 9 } },
      ];

  Object.keys(styleMap).forEach((cellRef) => {
    if (!ws[cellRef]) ws[cellRef] = { t: "s", v: "" };
    ws[cellRef].s = styleMap[cellRef];
  });

  XLSX.utils.book_append_sheet(
    wb,
    ws,
    isSingleCleaner ? "Single Cleaner" : "All Cleaners",
  );
  return workbookToBuffer(wb);
};
