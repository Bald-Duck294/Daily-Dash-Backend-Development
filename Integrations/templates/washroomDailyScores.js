import {
  jsPDF,
  autoTable,
  XLSX,
  formatScore,
  pdfToBuffer,
  workbookToBuffer,
} from "./shared.js";

const getScoreColor = (score) => {
  if (!score && score !== 0)
    return { fillColor: [226, 232, 240], textColor: [100, 116, 139] };
  if (score >= 9)
    return { fillColor: [187, 247, 208], textColor: [20, 83, 45] };
  if (score >= 8)
    return { fillColor: [187, 247, 208], textColor: [22, 101, 52] };
  if (score >= 7)
    return { fillColor: [254, 243, 199], textColor: [113, 63, 18] };
  if (score >= 6)
    return { fillColor: [254, 215, 170], textColor: [124, 45, 18] };
  return { fillColor: [254, 202, 202], textColor: [127, 29, 29] };
};

const sortWashroomsByActivity = (data = []) =>
  [...data].sort((a, b) => {
    const getActiveCount = (w) => {
      if (w.active_days_count !== undefined) return w.active_days_count;
      if (!w.daily_scores) return Number(w.average_score) > 0 ? 1 : 0;
      return Object.values(w.daily_scores).filter(
        (s) => s !== null && s !== undefined,
      ).length;
    };
    const aActive = getActiveCount(a);
    const bActive = getActiveCount(b);
    const aHas =
      aActive > 0 ||
      (Number(a.average_score) || 0) > 0 ||
      (a.total_inspections || 0) > 0;
    const bHas =
      bActive > 0 ||
      (Number(b.average_score) || 0) > 0 ||
      (b.total_inspections || 0) > 0;

    if (aHas && !bHas) return -1;
    if (!aHas && bHas) return 1;
    if (aHas && bHas) {
      if (bActive !== aActive) return bActive - aActive;
      const scoreDiff =
        (Number(b.average_score) || 0) - (Number(a.average_score) || 0);
      if (scoreDiff !== 0) return scoreDiff;
      return (a.washroom_name || "").localeCompare(b.washroom_name || "");
    }
    return (a.washroom_name || "").localeCompare(b.washroom_name || "");
  });

export const exportHygieneTrendToPDF = (data = [], metadata = {}) => {
  const reportTitle =
    metadata?.dynamic_report_name ||
    metadata?.report_type ||
    "Hygiene Trend Report";
  const doc = new jsPDF("l", "mm", "a4");
  let currentY = 25;

  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 58, 138);
  doc.text(reportTitle, 14, 15);

  doc.setDrawColor(30, 58, 138);
  doc.setLineWidth(0.5);
  doc.line(14, 18, 283, 18);

  let dateColumns = [];
  if (data && data.length > 0 && data[0].daily_scores) {
    dateColumns = Object.keys(data[0].daily_scores)
      .sort()
      .map((dateStr) => {
        const date = new Date(dateStr);
        const day = date.getDate();
        const monthNames = [
          "Jan",
          "Feb",
          "Mar",
          "Apr",
          "May",
          "Jun",
          "Jul",
          "Aug",
          "Sep",
          "Oct",
          "Nov",
          "Dec",
        ];
        const month = monthNames[date.getMonth()];
        return { key: dateStr, label: `${day} ${month}` };
      });
  }

  const sortedData = sortWashroomsByActivity(data);

  const totalWashrooms = metadata?.total_washrooms || sortedData.length || 0;
  const overallAvgScore = metadata?.overall_avg_score || 0;

  let topPerformer = "N/A";
  let topPerformerScore = 0;
  let lowPerformer = "N/A";
  let lowPerformerScore = 10;

  if (sortedData.length > 0) {
    const sorted = [...sortedData].sort(
      (a, b) => (Number(b.average_score) || 0) - (Number(a.average_score) || 0),
    );
    topPerformer = sorted[0]?.washroom_name || "N/A";
    topPerformerScore = sorted[0]?.average_score || 0;

    const activeOnly = sortedData.filter(
      (w) => (Number(w.average_score) || 0) > 0,
    );
    if (activeOnly.length > 0) {
      const sortedLow = [...activeOnly].sort(
        (a, b) =>
          (Number(a.average_score) || 0) - (Number(b.average_score) || 0),
      );
      lowPerformer = sortedLow[0]?.washroom_name || "N/A";
      lowPerformerScore = sortedLow[0]?.average_score || 0;
    }
  }

  const excellentCount = sortedData.filter((w) => w.average_score >= 9).length;
  const goodCount = sortedData.filter(
    (w) => w.average_score >= 7 && w.average_score < 9,
  ).length;
  const averageCount = sortedData.filter(
    (w) => w.average_score >= 5 && w.average_score < 7,
  ).length;
  const poorCount = sortedData.filter((w) => w.average_score < 5).length;

  autoTable(doc, {
    head: [["Organization", "Date Range", "Total Washrooms", "Generated On"]],
    body: [
      [
        metadata?.organization || "N/A",
        `${metadata?.date_range?.start || "N/A"} to ${metadata?.date_range?.end || "N/A"}`,
        totalWashrooms,
        new Date(metadata?.generated_on || Date.now()).toLocaleString("en-IN", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        }),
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

  currentY = doc.lastAutoTable.finalY + 3;

  autoTable(doc, {
    head: [
      [
        "Overall Avg Score",
        "Top Performer",
        "Low Performer",
        "Excellent (9+)",
        "Good (7-9)",
        "Average (5-7)",
        "Poor (<5)",
      ],
    ],
    body: [
      [
        formatScore(overallAvgScore),
        `${topPerformer} (${formatScore(topPerformerScore)})`,
        `${lowPerformer} (${formatScore(lowPerformerScore)})`,
        `${excellentCount} ${excellentCount === 1 ? "Washroom" : "Washrooms"}`,
        `${goodCount} ${goodCount === 1 ? "Washroom" : "Washrooms"}`,
        `${averageCount} ${averageCount === 1 ? "Washroom" : "Washrooms"}`,
        `${poorCount} ${poorCount === 1 ? "Washroom" : "Washrooms"}`,
      ],
    ],
    startY: currentY,
    theme: "grid",
    headStyles: {
      fillColor: [16, 185, 129],
      textColor: 255,
      fontStyle: "bold",
      fontSize: 8,
      halign: "center",
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [30, 41, 59],
      halign: "center",
      cellPadding: 3,
      fontStyle: "bold",
      fillColor: [236, 253, 245],
    },
    margin: { left: 14, right: 14 },
  });

  currentY = doc.lastAutoTable.finalY + 5;

  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(51, 65, 85);
  doc.text("Daily Hygiene Trend - Washroom Wise", 14, currentY);
  currentY += 3;

  const dailyScoresArray = sortedData.map((washroom, index) => {
    const dailyScores = dateColumns.map((dateObj) =>
      formatScore(washroom.daily_scores?.[dateObj.key]),
    );

    return [
      index + 1,
      washroom.washroom_name,
      washroom.zone_type || "N/A",
      ...dailyScores,
      formatScore(washroom.average_score),
    ];
  });

  const tableHeaders = [
    "Sr",
    "Washroom",
    "Zone",
    ...dateColumns.map((d) => d.label),
    "Avg",
  ];

  const dateColumnCount = Math.max(1, dateColumns.length);
  const pageWidth = doc.internal.pageSize.getWidth();
  const availableWidth = pageWidth - 28;
  const srWidth = 8;
  const zoneWidth = 22;
  const avgWidth = 11;
  const baseWashroomWidth = 46;
  const remainingWidth =
    availableWidth - (srWidth + baseWashroomWidth + zoneWidth + avgWidth);
  const dateColumnWidth = Math.max(5.5, remainingWidth / dateColumnCount);
  const washroomWidth = Math.max(
    36,
    availableWidth -
      (srWidth + zoneWidth + avgWidth + dateColumnWidth * dateColumns.length),
  );

  const columnStyles = {
    0: { halign: "center", cellWidth: srWidth },
    1: { halign: "left", cellWidth: washroomWidth },
    2: { halign: "center", cellWidth: zoneWidth },
  };

  dateColumns.forEach((_, idx) => {
    columnStyles[3 + idx] = {
      halign: "center",
      cellWidth: dateColumnWidth,
      fontSize: 5.5,
    };
  });

  columnStyles[3 + dateColumns.length] = {
    halign: "center",
    cellWidth: avgWidth,
    fontStyle: "bold",
  };

  autoTable(doc, {
    head: [tableHeaders],
    body: dailyScoresArray,
    startY: currentY,
    tableWidth: availableWidth,
    theme: "grid",
    headStyles: {
      fillColor: [37, 99, 235],
      textColor: 255,
      fontStyle: "bold",
      fontSize: 5.5,
      halign: "center",
      cellPadding: 1,
    },
    bodyStyles: {
      fontSize: 5.5,
      textColor: 50,
      cellPadding: 1,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles,
    didDrawCell: function (cellData) {
      const columnIndex = cellData.column.index;
      const isDateColumn =
        columnIndex >= 3 && columnIndex < 3 + dateColumns.length;
      const isAvgColumn = columnIndex === 3 + dateColumns.length;

      if ((isDateColumn || isAvgColumn) && cellData.section === "body") {
        const scoreValue = dailyScoresArray[cellData.row.index]?.[columnIndex];

        if (scoreValue && scoreValue !== "N/A" && scoreValue !== "-") {
          const numScore = parseFloat(scoreValue);
          const colors = getScoreColor(numScore);

          doc.setFillColor(...colors.fillColor);
          doc.rect(
            cellData.cell.x,
            cellData.cell.y,
            cellData.cell.width,
            cellData.cell.height,
            "F",
          );

          doc.setTextColor(...colors.textColor);
          doc.setFontSize(5.5);
          if (isAvgColumn) {
            doc.setFont("helvetica", "bold");
          }
          doc.text(
            scoreValue.toString(),
            cellData.cell.x + cellData.cell.width / 2,
            cellData.cell.y + cellData.cell.height / 2 + 1,
            { align: "center", baseline: "middle" },
          );
        }
      }
    },
    margin: { left: 14, right: 14 },
  });

  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.setTextColor(150);
    doc.text(
      `Page ${i} of ${pageCount} - Confidential - Tadoba Smart Washroom Management`,
      doc.internal.pageSize.width / 2,
      doc.internal.pageSize.height - 8,
      { align: "center" },
    );
  }

  return pdfToBuffer(doc);
};

export const exportHygieneTrendToExcel = (data = [], metadata = {}) => {
  const reportTitle =
    metadata?.dynamic_report_name ||
    metadata?.report_type ||
    "Washroom Daily Scores Report";

  const getDateRangeDisplay = () => {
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
      return "Beginning to Now";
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
    if (
      startDate &&
      endDate &&
      startDate !== "Beginning" &&
      endDate !== "Now"
    ) {
      const formattedStart = formatDate(startDate);
      const formattedEnd = formatDate(endDate);
      return formattedStart === formattedEnd
        ? formattedStart
        : `${formattedStart} to ${formattedEnd}`;
    }
    if (
      (!startDate || startDate === "Beginning") &&
      endDate &&
      endDate !== "Now"
    ) {
      return `Beginning to ${formatDate(endDate)}`;
    }
    return "Date Range Not Specified";
  };

  let dateColumns = [];
  if (data && data.length > 0 && data[0].daily_scores) {
    const rawKeys = Object.keys(data[0].daily_scores);
    dateColumns = rawKeys.map((key, idx) => {
      let label = metadata?.date_columns?.[idx];
      if (!label) {
        const d = new Date(key);
        label = !isNaN(d.getTime())
          ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })
          : key;
      }
      return { key, label };
    });
  } else if (metadata?.date_columns && metadata.date_columns.length > 0) {
    dateColumns = metadata.date_columns.map((label) => ({
      key: label,
      label,
    }));
  }

  const sortedData = sortWashroomsByActivity(data);

  const totalWashrooms = sortedData.length;
  const activeWashrooms = sortedData.filter((w) => {
    const activeDays = w.daily_scores
      ? Object.values(w.daily_scores).filter(
          (s) => s !== null && s !== undefined,
        ).length
      : 0;
    return (
      activeDays > 0 ||
      (Number(w.average_score) || 0) > 0 ||
      (w.total_inspections || 0) > 0
    );
  }).length;

  const overallAvgScore = metadata?.overall_avg_score
    ? Number(metadata.overall_avg_score).toFixed(1)
    : totalWashrooms > 0
      ? (
          sortedData.reduce(
            (acc, w) => acc + (Number(w.average_score) || 0),
            0,
          ) / totalWashrooms
        ).toFixed(1)
      : "0.0";

  let topPerformer = "N/A";
  if (sortedData.length > 0) {
    const withScores = [...sortedData].sort(
      (a, b) => (Number(b.average_score) || 0) - (Number(a.average_score) || 0),
    );
    if (withScores[0] && Number(withScores[0].average_score) > 0) {
      topPerformer = `${withScores[0].washroom_name} (${Number(withScores[0].average_score).toFixed(1)})`;
    }
  }

  const totalDays = dateColumns.length || metadata?.total_days || 0;
  const numCols = 3 + dateColumns.length + 1;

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
    cardScoreText: "B45309",
    cardDurationText: "334155",
    tableHeaderBg: "334155",
    tableHeaderText: "FFFFFF",
    rowOddBg: "F8FAFC",
    scoreHighBg: "DCFCE7",
    scoreHighText: "15803D",
    scoreGoodBg: "E0F2FE",
    scoreGoodText: "0369A1",
    scoreMidBg: "FEF3C7",
    scoreMidText: "B45309",
    scoreLowBg: "FEE2E2",
    scoreLowText: "DC2626",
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

  const titleRow = Array(numCols).fill("");
  titleRow[0] = reportTitle.toUpperCase();
  worksheetData.push(titleRow);
  for (let c = 0; c < numCols; c++) {
    const col = XLSX.utils.encode_col(c);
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

  const subRow = Array(numCols).fill("");
  subRow[0] = `Daily Hygiene Trend & Washroom Inspection Audit | Generated on: ${formattedGeneratedOn}`;
  worksheetData.push(subRow);
  for (let c = 0; c < numCols; c++) {
    const col = XLSX.utils.encode_col(c);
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

  const dateRangeDisplay = getDateRangeDisplay();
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
    alignment: { horizontal: "center", vertical: "center" },
    border: {
      left: { style: "thin", color: { rgb: colors.borderColor } },
      right: { style: "thin", color: { rgb: colors.borderColor } },
      top: { style: "thin", color: { rgb: colors.borderColor } },
      bottom: { style: "thin", color: { rgb: colors.borderColor } },
    },
  };

  const metaRow = Array(numCols).fill("");
  metaRow[0] = "ORGANIZATION";
  metaRow[1] = metadata.organization || "N/A";
  if (numCols > 3) metaRow[3] = "DATE RANGE";
  if (numCols > 4) metaRow[4] = dateRangeDisplay;
  if (numCols > 6) metaRow[6] = "REPORT TYPE";
  if (numCols > 7) metaRow[7] = reportTitle;
  worksheetData.push(metaRow);

  for (let c = 0; c < numCols; c++) {
    const col = XLSX.utils.encode_col(c);
    styleMap[`${col}4`] = valStyle;
  }
  styleMap["A4"] = labelStyle;
  if (numCols > 3) styleMap[XLSX.utils.encode_col(3) + "4"] = labelStyle;
  if (numCols > 6) styleMap[XLSX.utils.encode_col(6) + "4"] = labelStyle;

  worksheetData.push([]);

  const banner1 = Array(numCols).fill("");
  banner1[0] = "EXECUTIVE SUMMARY & OPERATIONAL METRICS";
  worksheetData.push(banner1);
  for (let c = 0; c < numCols; c++) {
    const col = XLSX.utils.encode_col(c);
    styleMap[`${col}6`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 10,
        color: { rgb: colors.bannerText },
      },
      fill: { fgColor: { rgb: colors.bannerBg }, patternType: "solid" },
      alignment: { horizontal: "left", vertical: "center" },
      border: {
        bottom: { style: "medium", color: { rgb: colors.bannerBorderBottom } },
      },
    };
  }

  const kpiLabelStyle = {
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

  const kpiRow1 = Array(numCols).fill("");
  kpiRow1[0] = "Total Washrooms";
  if (numCols > 2) kpiRow1[2] = "Active Washrooms";
  if (numCols > 4) kpiRow1[4] = "Overall Avg Score";
  if (numCols > 6) kpiRow1[6] = "Top Performer";
  if (numCols > 9) kpiRow1[9] = "Audited Days";
  worksheetData.push(kpiRow1);

  const kpiRow2 = Array(numCols).fill("");
  kpiRow2[0] = totalWashrooms;
  if (numCols > 2) kpiRow2[2] = activeWashrooms;
  if (numCols > 4) kpiRow2[4] = overallAvgScore;
  if (numCols > 6) kpiRow2[6] = topPerformer;
  if (numCols > 9) kpiRow2[9] = `${totalDays} Days`;
  worksheetData.push(kpiRow2);

  for (let c = 0; c < numCols; c++) {
    const col = XLSX.utils.encode_col(c);
    styleMap[`${col}7`] = kpiLabelStyle;
    styleMap[`${col}8`] = createKpiCardValStyle(colors.cardTotalText);
  }
  for (let c = 0; c < Math.min(2, numCols); c++)
    styleMap[`${XLSX.utils.encode_col(c)}8`] = createKpiCardValStyle(
      colors.cardTotalText,
    );
  for (let c = 2; c < Math.min(4, numCols); c++)
    styleMap[`${XLSX.utils.encode_col(c)}8`] = createKpiCardValStyle(
      colors.cardCompletedText,
    );
  for (let c = 4; c < Math.min(6, numCols); c++)
    styleMap[`${XLSX.utils.encode_col(c)}8`] = createKpiCardValStyle(
      colors.cardScoreText,
    );
  for (let c = 6; c < Math.min(9, numCols); c++)
    styleMap[`${XLSX.utils.encode_col(c)}8`] = createKpiCardValStyle(
      colors.cardOngoingText,
    );
  for (let c = 9; c < numCols; c++)
    styleMap[`${XLSX.utils.encode_col(c)}8`] = createKpiCardValStyle(
      colors.cardDurationText,
    );

  worksheetData.push([]);

  const banner2 = Array(numCols).fill("");
  banner2[0] = "DAILY WASHROOM HYGIENE TREND & SCORE MATRIX";
  worksheetData.push(banner2);
  for (let c = 0; c < numCols; c++) {
    const col = XLSX.utils.encode_col(c);
    styleMap[`${col}10`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 10,
        color: { rgb: colors.bannerText },
      },
      fill: { fgColor: { rgb: colors.bannerBg }, patternType: "solid" },
      alignment: { horizontal: "left", vertical: "center" },
      border: {
        bottom: { style: "medium", color: { rgb: colors.bannerBorderBottom } },
      },
    };
  }

  const tableHeaders = [
    "Sr. No.",
    "Washroom Name",
    "Zone Type",
    ...dateColumns.map((d) => d.label),
    "Average Score",
  ];
  worksheetData.push(tableHeaders);

  for (let c = 0; c < numCols; c++) {
    const col = XLSX.utils.encode_col(c);
    styleMap[`${col}11`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 10.5,
        color: { rgb: colors.tableHeaderText },
      },
      fill: { fgColor: { rgb: colors.tableHeaderBg }, patternType: "solid" },
      alignment: {
        horizontal: c === 0 || c >= 3 ? "center" : "left",
        vertical: "center",
      },
      border: {
        left: { style: "thin", color: { rgb: "475569" } },
        right: { style: "thin", color: { rgb: "475569" } },
        top: { style: "thin", color: { rgb: "475569" } },
        bottom: { style: "medium", color: { rgb: "0F172A" } },
      },
    };
  }

  const getScoreStyle = (scoreVal, isOdd) => {
    if (scoreVal === "-" || scoreVal === null || scoreVal === undefined) {
      return createCellStyle(
        isOdd ? colors.rowOddBg : "FFFFFF",
        "94A3B8",
        false,
        "center",
      );
    }
    const num = parseFloat(scoreVal);
    if (isNaN(num) || num === 0) {
      return createCellStyle(
        isOdd ? colors.rowOddBg : "FFFFFF",
        "94A3B8",
        false,
        "center",
      );
    }
    if (num >= 9.0)
      return createCellStyle(
        colors.scoreHighBg,
        colors.scoreHighText,
        true,
        "center",
      );
    if (num >= 7.5)
      return createCellStyle(
        colors.scoreGoodBg,
        colors.scoreGoodText,
        true,
        "center",
      );
    if (num >= 6.0)
      return createCellStyle(
        colors.scoreMidBg,
        colors.scoreMidText,
        true,
        "center",
      );
    return createCellStyle(
      colors.scoreLowBg,
      colors.scoreLowText,
      true,
      "center",
    );
  };

  sortedData.forEach((w, idx) => {
    const rowNum = 12 + idx;
    const isOdd = idx % 2 === 1;
    const bg = isOdd ? colors.rowOddBg : "FFFFFF";

    const dailyScores = dateColumns.map((dateObj) => {
      const score = w.daily_scores ? w.daily_scores[dateObj.key] : null;
      if (score === null || score === undefined) return "-";
      return typeof score === "number" ? score.toFixed(1) : score;
    });

    const avgDisplay =
      w.average_score !== null &&
      w.average_score !== undefined &&
      Number(w.average_score) > 0
        ? Number(w.average_score).toFixed(1)
        : "0.0";

    const row = [
      idx + 1,
      w.washroom_name,
      w.zone_type || "N/A",
      ...dailyScores,
      avgDisplay,
    ];
    worksheetData.push(row);

    for (let c = 0; c < numCols; c++) {
      const col = XLSX.utils.encode_col(c);
      const cellRef = `${col}${rowNum}`;

      if (c === 0) {
        styleMap[cellRef] = createCellStyle(bg, "64748B", false, "center");
      } else if (c === 1) {
        styleMap[cellRef] = createCellStyle(bg, "0F172A", true, "left");
      } else if (c === 2) {
        styleMap[cellRef] = createCellStyle(bg, "334155", false, "left");
      } else {
        styleMap[cellRef] = getScoreStyle(row[c], isOdd);
      }
    }
  });

  const merges = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: numCols - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: numCols - 1 } },
    { s: { r: 5, c: 0 }, e: { r: 5, c: numCols - 1 } },
    { s: { r: 9, c: 0 }, e: { r: 9, c: numCols - 1 } },
  ];
  if (numCols >= 8) {
    merges.push(
      { s: { r: 3, c: 1 }, e: { r: 3, c: 2 } },
      { s: { r: 3, c: 4 }, e: { r: 3, c: 5 } },
      { s: { r: 3, c: 7 }, e: { r: 3, c: numCols - 1 } },
    );
  }
  if (numCols >= 10) {
    merges.push(
      { s: { r: 6, c: 0 }, e: { r: 6, c: 1 } },
      { s: { r: 7, c: 0 }, e: { r: 7, c: 1 } },
      { s: { r: 6, c: 2 }, e: { r: 6, c: 3 } },
      { s: { r: 7, c: 2 }, e: { r: 7, c: 3 } },
      { s: { r: 6, c: 4 }, e: { r: 6, c: 5 } },
      { s: { r: 7, c: 4 }, e: { r: 7, c: 5 } },
      { s: { r: 6, c: 6 }, e: { r: 6, c: 8 } },
      { s: { r: 7, c: 6 }, e: { r: 7, c: 8 } },
      { s: { r: 6, c: 9 }, e: { r: 6, c: numCols - 1 } },
      { s: { r: 7, c: 9 }, e: { r: 7, c: numCols - 1 } },
    );
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(worksheetData);
  ws["!merges"] = merges;

  Object.keys(styleMap).forEach((cellRef) => {
    if (!ws[cellRef]) ws[cellRef] = {};
    ws[cellRef].s = styleMap[cellRef];
  });

  ws["!cols"] = [
    { wch: 8 },
    { wch: 32 },
    { wch: 16 },
    ...dateColumns.map(() => ({ wch: 12 })),
    { wch: 15 },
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
  for (let i = 0; i < sortedData.length; i++) {
    rowHeights.push({ hpt: 22 });
  }
  ws["!rows"] = rowHeights;

  XLSX.utils.book_append_sheet(wb, ws, "Hygiene Trend Matrix");
  return workbookToBuffer(wb);
};
