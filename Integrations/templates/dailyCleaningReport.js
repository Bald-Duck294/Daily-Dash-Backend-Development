import {
  jsPDF,
  autoTable,
  XLSX,
  getTaskInfo,
  pdfToBuffer,
  workbookToBuffer,
} from "./shared.js";

export const exportDailyTaskToPDF = (data = [], metadata = {}) => {
  const doc = new jsPDF("l", "mm", "a4");
  const reportTitle =
    metadata.dynamic_report_name || metadata.report_type || "Daily Task Report";

  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 58, 138);
  doc.text(reportTitle, 14, 15);

  doc.setDrawColor(30, 58, 138);
  doc.setLineWidth(0.5);
  doc.line(14, 18, 283, 18);

  let currentY = 25;

  autoTable(doc, {
    head: [["Organization", "Report Type", "Date Range", "Generated On"]],
    body: [
      [
        metadata.organization || "N/A",
        reportTitle,
        `${metadata.date_range?.start || "N/A"} to ${metadata.date_range?.end || "N/A"}`,
        new Date(metadata.generated_on || Date.now()).toLocaleString("en-CA", {
          year: "numeric",
          month: "short",
          day: "2-digit",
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

  const totalTasks = metadata.total_tasks ?? data.length;
  const completedTasks =
    metadata.completed_tasks ??
    data.filter((t) => t.status === "completed").length;
  const ongoingTasks =
    metadata.ongoing_tasks ?? data.filter((t) => t.status === "ongoing").length;
  const completionRate =
    totalTasks > 0 ? ((completedTasks / totalTasks) * 100).toFixed(1) : 0;

  autoTable(doc, {
    head: [["Total Cleanings", "Completed", "Ongoing", "Completion Rate"]],
    body: [[totalTasks, completedTasks, ongoingTasks, `${completionRate}%`]],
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

  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(51, 65, 85);
  doc.text("Cleaning Details", 14, currentY);

  currentY += 3;

  const formatDateTimeForPDF = (date) => {
    if (!date) return "Ongoing";
    return new Date(date).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  };

  const tableData = data.map((task, index) => {
    const taskInfo = getTaskInfo(task);
    return [
      index + 1,
      task.cleaner_name || "N/A",
      task.washroom_full_name || "N/A",
      formatDateTimeForPDF(task.task_start_time),
      formatDateTimeForPDF(task.task_end_time),
      taskInfo.isOverdue ? "Overdue" : taskInfo.durationDisplay,
      task.ai_score !== undefined && task.ai_score !== null
        ? Number(task.ai_score).toFixed(1)
        : "N/A",
      task.washroom_avg_rating !== undefined &&
      task.washroom_avg_rating !== null
        ? Number(task.washroom_avg_rating).toFixed(1)
        : "N/A",
      taskInfo.status,
    ];
  });

  autoTable(doc, {
    head: [
      [
        "#",
        "Cleaner Name",
        "Location / Washroom",
        "Start Time",
        "End Time",
        "Duration",
        "AI Score (0-10)",
        "Avg. Score/Rating (0-10)",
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
      7: { halign: "center" },
      8: {
        halign: "center",
        fontStyle: "bold",
      },
    },
    didParseCell: function (cellData) {
      if (cellData.section === "body") {
        if (cellData.column.index === 5 && cellData.cell.raw === "Overdue") {
          cellData.cell.styles.textColor = [220, 38, 38];
          cellData.cell.styles.fontStyle = "bold";
        }
        if (cellData.column.index === 8) {
          const status = cellData.cell.raw;
          if (status === "COMPLETED") {
            cellData.cell.styles.textColor = [22, 163, 74];
          } else if (status === "ONGOING") {
            cellData.cell.styles.textColor = [59, 130, 246];
          } else if (status === "INCOMPLETE") {
            cellData.cell.styles.textColor = [234, 179, 8];
          } else if (status === "OVERDUE") {
            cellData.cell.styles.textColor = [220, 38, 38];
            cellData.cell.styles.fontStyle = "bold";
          }
        }
      }
    },
    margin: { left: 14, right: 14 },
  });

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

export const exportDailyTaskToExcel = (data = [], metadata = {}) => {
  const reportTitle =
    metadata.dynamic_report_name ||
    metadata.report_type ||
    "Daily Cleaning Report";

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
    cardOverdueText: "B91C1C",
    cardRateText: "334155",
    cardScoreText: "B45309",
    tableHeaderBg: "334155",
    tableHeaderText: "FFFFFF",
    rowEvenBg: "FFFFFF",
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

  const formatDateTimeForExcel = (date) => {
    if (!date) return "Ongoing";
    return new Date(date).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  };

  const totalTasks = metadata.total_tasks || data.length;
  const completedTasks =
    metadata.completed_tasks !== undefined
      ? metadata.completed_tasks
      : data.filter((t) => t.status === "completed").length;
  const ongoingTasks =
    metadata.ongoing_tasks !== undefined
      ? metadata.ongoing_tasks
      : data.filter((t) => t.status === "ongoing").length;
  const overdueTasks = data.filter((t) => getTaskInfo(t).isOverdue).length;
  const completionRate =
    totalTasks > 0
      ? ((completedTasks / totalTasks) * 100).toFixed(1) + "%"
      : "0.0%";
  const avgAiScore =
    data.length > 0
      ? (
          data.reduce((sum, t) => sum + (Number(t.ai_score) || 0), 0) /
          data.length
        ).toFixed(1)
      : "N/A";

  const worksheetData = [];
  const styleMap = {};

  const titleRow = [reportTitle.toUpperCase(), "", "", "", "", "", "", "", ""];
  worksheetData.push(titleRow);
  for (let c = 0; c <= 8; c++) {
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

  const subText = `Comprehensive Cleaning Audit & Activity Log | Generated on: ${new Date(
    metadata.generated_on || Date.now(),
  ).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  })}`;
  worksheetData.push([subText, "", "", "", "", "", "", "", ""]);
  for (let c = 0; c <= 8; c++) {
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

  worksheetData.push([
    "ORGANIZATION",
    metadata.organization || "N/A",
    "",
    "DATE RANGE",
    `${metadata.date_range?.start || "N/A"} to ${metadata.date_range?.end || "N/A"}`,
    "",
    "REPORT TYPE",
    reportTitle,
    "",
  ]);
  const metaRow = worksheetData.length;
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
  styleMap[`A${metaRow}`] = labelStyle;
  styleMap[`B${metaRow}`] = valStyle;
  styleMap[`C${metaRow}`] = valStyle;
  styleMap[`D${metaRow}`] = labelStyle;
  styleMap[`E${metaRow}`] = valStyle;
  styleMap[`F${metaRow}`] = valStyle;
  styleMap[`G${metaRow}`] = labelStyle;
  styleMap[`H${metaRow}`] = valStyle;
  styleMap[`I${metaRow}`] = valStyle;

  worksheetData.push([]);

  worksheetData.push([
    "EXECUTIVE SUMMARY & OPERATIONAL METRICS",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  const kpiBannerRow = worksheetData.length;
  for (let c = 0; c <= 8; c++) {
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

  worksheetData.push([
    "Total Cleanings",
    "",
    "Completed Tasks",
    "",
    "Ongoing Tasks",
    "Overdue Tasks",
    "Completion Rate",
    "Avg AI Score",
    "",
  ]);
  const kpiHeaderRow = worksheetData.length;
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
  for (let c = 0; c <= 8; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}${kpiHeaderRow}`] = kpiHdrStyle;
  }

  worksheetData.push([
    totalTasks,
    "",
    completedTasks,
    "",
    ongoingTasks,
    overdueTasks,
    completionRate,
    avgAiScore,
    "",
  ]);
  const kpiValRow = worksheetData.length;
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

  styleMap[`A${kpiValRow}`] = createKpiCardValStyle(colors.cardTotalText);
  styleMap[`B${kpiValRow}`] = createKpiCardValStyle(colors.cardTotalText);
  styleMap[`C${kpiValRow}`] = createKpiCardValStyle(colors.cardCompletedText);
  styleMap[`D${kpiValRow}`] = createKpiCardValStyle(colors.cardCompletedText);
  styleMap[`E${kpiValRow}`] = createKpiCardValStyle(colors.cardOngoingText);
  styleMap[`F${kpiValRow}`] = createKpiCardValStyle(colors.cardOverdueText);
  styleMap[`G${kpiValRow}`] = createKpiCardValStyle(colors.cardRateText);
  styleMap[`H${kpiValRow}`] = createKpiCardValStyle(colors.cardScoreText);
  styleMap[`I${kpiValRow}`] = createKpiCardValStyle(colors.cardScoreText);

  worksheetData.push([]);

  worksheetData.push([
    "CLEANING TASK ACTIVITY LOGS & AUDIT TRAIL",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  const tableBannerRow = worksheetData.length;
  for (let c = 0; c <= 8; c++) {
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

  const tableHeaders = [
    "Sr. No.",
    "Cleaner Name",
    "Location / Washroom",
    "Start Time",
    "End Time",
    "Duration",
    "AI Score (0-10)",
    "Washroom Rating",
    "Status",
  ];
  worksheetData.push(tableHeaders);
  const tableHeaderRowNum = worksheetData.length;
  tableHeaders.forEach((_, colIdx) => {
    const colLetter = String.fromCharCode(65 + colIdx);
    const align = colIdx === 1 || colIdx === 2 ? "left" : "center";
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

  let validScoresSum = 0;
  let validScoresCount = 0;
  let validRatingsSum = 0;
  let validRatingsCount = 0;

  data.forEach((task, idx) => {
    const taskInfo = getTaskInfo(task);
    const isOverdue = taskInfo.isOverdue;
    const durationText = isOverdue ? "Overdue" : taskInfo.durationDisplay;

    const aiScoreNum = Number(task.ai_score);
    if (
      !isNaN(aiScoreNum) &&
      task.ai_score !== null &&
      task.ai_score !== undefined
    ) {
      validScoresSum += aiScoreNum;
      validScoresCount++;
    }

    const ratingNum = Number(task.washroom_avg_rating);
    if (
      !isNaN(ratingNum) &&
      task.washroom_avg_rating !== null &&
      task.washroom_avg_rating !== undefined
    ) {
      validRatingsSum += ratingNum;
      validRatingsCount++;
    }

    const dataRow = [
      idx + 1,
      task.cleaner_name || "N/A",
      task.washroom_full_name || "N/A",
      formatDateTimeForExcel(task.task_start_time),
      formatDateTimeForExcel(task.task_end_time),
      durationText,
      !isNaN(aiScoreNum) &&
      task.ai_score !== null &&
      task.ai_score !== undefined
        ? aiScoreNum.toFixed(1)
        : "N/A",
      !isNaN(ratingNum) &&
      task.washroom_avg_rating !== null &&
      task.washroom_avg_rating !== undefined
        ? ratingNum.toFixed(1)
        : "N/A",
      taskInfo.status,
    ];

    const rowNum = worksheetData.length + 1;
    worksheetData.push(dataRow);

    const baseRowBg = idx % 2 === 0 ? "FFFFFF" : colors.rowOddBg;

    dataRow.forEach((_, colIdx) => {
      const colLetter = String.fromCharCode(65 + colIdx);
      let cellBg = baseRowBg;
      let cellText = "0F172A";
      let isBold = false;
      let align = "center";
      let borderCol = colors.borderColor;

      if (colIdx === 1 || colIdx === 2) {
        align = "left";
      }
      if (colIdx === 1) {
        isBold = true;
      }

      if (colIdx === 5) {
        if (isOverdue) {
          cellBg = colors.statusOverdueBg;
          cellText = colors.statusOverdueText;
          isBold = true;
        } else if (taskInfo.isIncomplete) {
          cellBg = colors.statusIncompleteBg;
          cellText = colors.statusIncompleteText;
          isBold = true;
        }
      }

      if (colIdx === 6 && !isNaN(aiScoreNum) && task.ai_score !== null) {
        isBold = true;
        if (aiScoreNum >= 8.0) {
          cellBg = colors.scoreHighBg;
          cellText = colors.scoreHighText;
        } else if (aiScoreNum >= 6.0) {
          cellBg = colors.scoreMidBg;
          cellText = colors.scoreMidText;
        } else {
          cellBg = colors.scoreLowBg;
          cellText = colors.scoreLowText;
        }
      }

      if (
        colIdx === 7 &&
        !isNaN(ratingNum) &&
        task.washroom_avg_rating !== null
      ) {
        isBold = true;
        if (ratingNum >= 8.0) {
          cellBg = colors.scoreHighBg;
          cellText = colors.scoreHighText;
        } else if (ratingNum >= 6.0) {
          cellBg = colors.scoreMidBg;
          cellText = colors.scoreMidText;
        } else {
          cellBg = colors.scoreLowBg;
          cellText = colors.scoreLowText;
        }
      }

      if (colIdx === 8) {
        isBold = true;
        if (taskInfo.status === "COMPLETED") {
          cellBg = colors.statusCompletedBg;
          cellText = colors.statusCompletedText;
        } else if (taskInfo.status === "OVERDUE") {
          cellBg = colors.statusOverdueBg;
          cellText = colors.statusOverdueText;
        } else if (taskInfo.status === "INCOMPLETE") {
          cellBg = colors.statusIncompleteBg;
          cellText = colors.statusIncompleteText;
        } else if (taskInfo.status === "ONGOING") {
          cellBg = colors.statusOngoingBg;
          cellText = colors.statusOngoingText;
        }
      }

      styleMap[`${colLetter}${rowNum}`] = createCellStyle(
        cellBg,
        cellText,
        isBold,
        align,
        10,
        "thin",
        borderCol,
      );
    });
  });

  const finalAvgAiScore =
    validScoresCount > 0
      ? (validScoresSum / validScoresCount).toFixed(1)
      : "N/A";
  const finalAvgRating =
    validRatingsCount > 0
      ? (validRatingsSum / validRatingsCount).toFixed(1)
      : "N/A";

  const summaryRow = [
    "",
    "TOTAL / OVERALL AVERAGES",
    `${data.length} Total Cleanings`,
    "",
    "",
    `${completedTasks} Completed / ${overdueTasks} Overdue`,
    finalAvgAiScore,
    finalAvgRating,
    completionRate,
  ];
  const summaryRowNum = worksheetData.length + 1;
  worksheetData.push(summaryRow);

  summaryRow.forEach((_, colIdx) => {
    const colLetter = String.fromCharCode(65 + colIdx);
    const align = colIdx === 1 ? "left" : "center";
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

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(worksheetData);

  ws["!cols"] = [
    { wch: 15 },
    { wch: 28 },
    { wch: 42 },
    { wch: 24 },
    { wch: 24 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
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

  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 8 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 8 } },
    { s: { r: 3, c: 1 }, e: { r: 3, c: 2 } },
    { s: { r: 3, c: 4 }, e: { r: 3, c: 5 } },
    { s: { r: 3, c: 7 }, e: { r: 3, c: 8 } },
    { s: { r: 5, c: 0 }, e: { r: 5, c: 8 } },
    { s: { r: 6, c: 0 }, e: { r: 6, c: 1 } },
    { s: { r: 7, c: 0 }, e: { r: 7, c: 1 } },
    { s: { r: 6, c: 2 }, e: { r: 6, c: 3 } },
    { s: { r: 7, c: 2 }, e: { r: 7, c: 3 } },
    { s: { r: 6, c: 7 }, e: { r: 6, c: 8 } },
    { s: { r: 7, c: 7 }, e: { r: 7, c: 8 } },
    { s: { r: 9, c: 0 }, e: { r: 9, c: 8 } },
  ];

  Object.keys(styleMap).forEach((cellRef) => {
    if (!ws[cellRef]) ws[cellRef] = { t: "s", v: "" };
    ws[cellRef].s = styleMap[cellRef];
  });

  XLSX.utils.book_append_sheet(wb, ws, "Daily Cleaning Report");
  return workbookToBuffer(wb);
};
