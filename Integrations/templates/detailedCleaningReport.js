import {
  jsPDF,
  autoTable,
  XLSX,
  formatScore,
  getTaskInfo,
  createImageLinksText,
  pdfToBuffer,
  workbookToBuffer,
} from "./shared.js";

const buildDetailedCleaningCommon = (data = [], metadata = {}) => {
  const reportTitle =
    metadata.dynamic_report_name ||
    metadata.report_type ||
    "Detailed Cleaning Report";

  const avgAiScore =
    data.length > 0
      ? data.reduce((sum, t) => sum + (Number(t.ai_score) || 0), 0) /
        data.length
      : 0;
  const totalImages = data.reduce(
    (sum, t) =>
      sum + (t.before_photo?.length || 0) + (t.after_photo?.length || 0),
    0,
  );
  const completedTasks = data.filter((t) => t.status === "completed").length;
  const ongoingTasks = data.length - completedTasks;

  const getDateRangeDisplay = () => {
    let startDate = metadata?.date_range?.start;
    let endDate = metadata?.date_range?.end;

    const isInvalid = (val) =>
      !val || val === "Beginning" || val === "Now" || val === "N/A";

    if (
      (isInvalid(startDate) || isInvalid(endDate)) &&
      Array.isArray(data) &&
      data.length > 0
    ) {
      const timestamps = data
        .map((item) => {
          const t =
            item.task_start_time ||
            item.created_at ||
            item.start_time ||
            item.date;
          return t ? new Date(t).getTime() : NaN;
        })
        .filter((t) => !isNaN(t));

      if (timestamps.length > 0) {
        if (isInvalid(startDate)) {
          startDate = new Date(Math.min(...timestamps))
            .toISOString()
            .split("T")[0];
        }
        if (isInvalid(endDate)) {
          endDate = new Date(Math.max(...timestamps))
            .toISOString()
            .split("T")[0];
        }
      }
    }

    const formatDate = (dateStr) => {
      if (
        !dateStr ||
        dateStr === "Beginning" ||
        dateStr === "Now" ||
        dateStr === "N/A"
      )
        return null;
      try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return d.toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
      } catch {
        return dateStr;
      }
    };

    const formattedStart = formatDate(startDate);
    const formattedEnd = formatDate(endDate);
    const todayFormatted = new Date().toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

    if (formattedStart && formattedEnd) {
      if (formattedStart === formattedEnd) return formattedStart;
      return `${formattedStart} to ${formattedEnd}`;
    }
    if (formattedStart) {
      return formattedStart === todayFormatted
        ? formattedStart
        : `${formattedStart} to ${todayFormatted}`;
    }
    if (formattedEnd) return formattedEnd;
    return todayFormatted;
  };

  const dateRangeDisplay = getDateRangeDisplay();

  const formatDateTimeForReport = (date) => {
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
    const beforeImages = task.before_photo || [];
    const afterImages = task.after_photo || [];

    return [
      index + 1,
      task.cleaner_name || "N/A",
      task.zone_name || "N/A",
      task.washroom_name || task.washroom_full_name || "N/A",
      formatDateTimeForReport(task.task_start_time),
      formatDateTimeForReport(task.task_end_time),
      formatScore(task.ai_score),
      taskInfo.status,
      createImageLinksText(beforeImages.slice(0, 6)),
      createImageLinksText(afterImages.slice(0, 6)),
    ];
  });

  return {
    reportTitle,
    avgAiScore,
    totalImages,
    completedTasks,
    ongoingTasks,
    dateRangeDisplay,
    formatDateTimeForReport,
    tableData,
  };
};

export const exportDetailedCleaningToPDF = (data = [], metadata = {}) => {
  const {
    reportTitle,
    avgAiScore,
    totalImages,
    completedTasks,
    ongoingTasks,
    dateRangeDisplay,
    tableData,
  } = buildDetailedCleaningCommon(data, metadata);

  const doc = new jsPDF("l", "mm", "a4");
  let currentY = 25;

  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 58, 138);
  doc.text(reportTitle, 14, 15);

  doc.setDrawColor(30, 58, 138);
  doc.setLineWidth(0.5);
  doc.line(14, 18, 283, 18);

  autoTable(doc, {
    head: [["Organization", "Report Type", "Date Range", "Generated On"]],
    body: [
      [
        metadata.organization || "N/A",
        reportTitle,
        dateRangeDisplay,
        new Date(metadata.generated_on || Date.now()).toLocaleString("en-IN", {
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
        "Total Reviews",
        "Completed",
        "Ongoing",
        "Avg AI Score",
        "Total Images",
      ],
    ],
    body: [
      [
        data.length,
        completedTasks,
        ongoingTasks,
        avgAiScore.toFixed(1),
        totalImages,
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

  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(51, 65, 85);
  doc.text("Cleaning Details with Image Links", 14, currentY);
  currentY += 3;

  const cellPositions = [];

  autoTable(doc, {
    head: [
      [
        "#",
        "Cleaner",
        "Zone Name",
        "Location",
        "Start Time",
        "End Time",
        "AI Score",
        "Status",
        "Before Images",
        "After Images",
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
      4: { halign: "center", cellWidth: 26 },
      5: { halign: "center", cellWidth: 26 },
      6: { halign: "center", cellWidth: 16 },
      7: { halign: "center", fontStyle: "bold", cellWidth: 20 },
      8: {
        halign: "center",
        textColor: [37, 99, 235],
        fontStyle: "italic",
        cellWidth: 38,
      },
      9: {
        halign: "center",
        textColor: [22, 163, 74],
        fontStyle: "italic",
        cellWidth: 38,
      },
    },
    didDrawCell: function (cellData) {
      if (cellData.column.index === 7 && cellData.section === "body") {
        const status = tableData[cellData.row.index][7];
        if (status === "COMPLETED") {
          doc.setTextColor(22, 163, 74);
        } else if (status === "INCOMPLETE") {
          doc.setTextColor(234, 179, 8);
        } else if (status === "OVERDUE") {
          doc.setTextColor(220, 38, 38);
        }
      }

      if (
        cellData.section === "body" &&
        (cellData.column.index === 8 || cellData.column.index === 9)
      ) {
        cellPositions.push({
          rowIndex: cellData.row.index,
          colIndex: cellData.column.index,
          x: cellData.cell.x,
          y: cellData.cell.y,
          width: cellData.cell.width,
          height: cellData.cell.height,
          pageNumber: doc.internal.getCurrentPageInfo().pageNumber,
        });
      }
    },
    margin: { left: 14, right: 14 },
  });

  data.forEach((task, taskIndex) => {
    const beforeImages = task.before_photo || [];
    const afterImages = task.after_photo || [];

    const beforeCell = cellPositions.find(
      (c) => c.rowIndex === taskIndex && c.colIndex === 8,
    );
    const afterCell = cellPositions.find(
      (c) => c.rowIndex === taskIndex && c.colIndex === 9,
    );

    doc.setFontSize(7);

    if (beforeCell && beforeImages.length > 0) {
      doc.setPage(beforeCell.pageNumber);
      const textParts = beforeImages.map((_, idx) => `Img${idx + 1}`);
      const fullText = textParts.join(", ");
      const textWidth = doc.getTextWidth(fullText);
      const startX = beforeCell.x + (beforeCell.width - textWidth) / 2;
      const linkY = beforeCell.y + beforeCell.height / 2 - 1;

      let currentX = startX;
      beforeImages.forEach((url, idx) => {
        const linkText = `Img${idx + 1}`;
        const linkWidth = doc.getTextWidth(linkText);
        doc.link(currentX, linkY, linkWidth, 3.5, { url });
        currentX += linkWidth;
        if (idx < beforeImages.length - 1) {
          currentX += doc.getTextWidth(", ");
        }
      });
    }

    if (afterCell && afterImages.length > 0) {
      doc.setPage(afterCell.pageNumber);
      const textParts = afterImages.map((_, idx) => `Img${idx + 1}`);
      const fullText = textParts.join(", ");
      const textWidth = doc.getTextWidth(fullText);
      const startX = afterCell.x + (afterCell.width - textWidth) / 2;
      const linkY = afterCell.y + afterCell.height / 2 - 1;

      let currentX = startX;
      afterImages.forEach((url, idx) => {
        const linkText = `Img${idx + 1}`;
        const linkWidth = doc.getTextWidth(linkText);
        doc.link(currentX, linkY, linkWidth, 3.5, { url });
        currentX += linkWidth;
        if (idx < afterImages.length - 1) {
          currentX += doc.getTextWidth(", ");
        }
      });
    }
  });

  currentY = doc.lastAutoTable.finalY + 5;
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.setFont("helvetica", "italic");
  doc.text(
    "Note: Image links (Img1, Img2, etc.) in the table are clickable. Full URLs available in Excel export.",
    14,
    currentY,
  );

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

export const exportDetailedCleaningToExcel = (data = [], metadata = {}) => {
  const {
    reportTitle,
    avgAiScore,
    totalImages,
    completedTasks,
    ongoingTasks,
    dateRangeDisplay,
    formatDateTimeForReport,
  } = buildDetailedCleaningCommon(data, metadata);

  const colors = {
    titleBg: "F1F5F9",
    titleText: "0F172A",
    titleBorderBottom: "2563EB",
    subtitleBg: "F8FAFC",
    subtitleText: "475569",
    subtitleBorderBottom: "CBD5E1",
    metaLabelBg: "F1F5F9",
    metaLabelText: "334155",
    metaValBg: "FFFFFF",
    metaValText: "0F172A",
    bannerBg: "F1F5F9",
    bannerText: "1E293B",
    bannerBorderBottom: "94A3B8",
    kpiHeaderBg: "F8FAFC",
    kpiHeaderText: "64748B",
    cardValBg: "FFFFFF",
    cardTotalText: "0F172A",
    cardCompletedText: "16A34A",
    cardOngoingText: "2563EB",
    cardScoreText: "059669",
    cardImagesText: "7C3AED",
    tableHeaderBg: "334155",
    tableHeaderText: "FFFFFF",
    borderColor: "E2E8F0",
    rowOddBg: "F8FAFC",
    statusCompletedBg: "DCFCE7",
    statusCompletedText: "166534",
    statusOngoingBg: "EFF6FF",
    statusOngoingText: "1E40AF",
    statusOverdueBg: "FEE2E2",
    statusOverdueText: "991B1B",
    statusIncompleteBg: "FEF3C7",
    statusIncompleteText: "92400E",
    scoreGreenBg: "DCFCE7",
    scoreGreenText: "166534",
    scoreAmberBg: "FEF3C7",
    scoreAmberText: "92400E",
    scoreRedBg: "FEE2E2",
    scoreRedText: "991B1B",
  };

  const styleMap = {};
  const worksheetData = [];

  worksheetData.push([
    reportTitle.toUpperCase(),
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  for (let c = 0; c <= 9; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}1`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 14,
        color: { rgb: colors.titleText },
      },
      fill: { fgColor: { rgb: colors.titleBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: {
        bottom: { style: "thick", color: { rgb: colors.titleBorderBottom } },
      },
    };
  }

  const genDateStr = new Date(
    metadata.generated_on || Date.now(),
  ).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  const subText = `Comprehensive Cleaning Audit & Activity Log | Generated on: ${genDateStr}`;
  worksheetData.push([subText, "", "", "", "", "", "", "", "", ""]);
  for (let c = 0; c <= 9; c++) {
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
    "",
    "DATE RANGE",
    dateRangeDisplay,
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
  styleMap[`D${metaRow}`] = valStyle;
  styleMap[`E${metaRow}`] = labelStyle;
  styleMap[`F${metaRow}`] = valStyle;
  styleMap[`G${metaRow}`] = valStyle;
  styleMap[`H${metaRow}`] = labelStyle;
  styleMap[`I${metaRow}`] = valStyle;
  styleMap[`J${metaRow}`] = valStyle;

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
    "",
  ]);
  const kpiBannerRow = worksheetData.length;
  for (let c = 0; c <= 9; c++) {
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
    "Total Reviews",
    "",
    "Completed Tasks",
    "",
    "Ongoing Tasks",
    "",
    "Avg AI Score",
    "",
    "Total Evidence Images",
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
  for (let c = 0; c <= 9; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}${kpiHeaderRow}`] = kpiHdrStyle;
  }

  worksheetData.push([
    data.length,
    "",
    completedTasks,
    "",
    ongoingTasks,
    "",
    avgAiScore.toFixed(1),
    "",
    totalImages,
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
  styleMap[`F${kpiValRow}`] = createKpiCardValStyle(colors.cardOngoingText);
  styleMap[`G${kpiValRow}`] = createKpiCardValStyle(colors.cardScoreText);
  styleMap[`H${kpiValRow}`] = createKpiCardValStyle(colors.cardScoreText);
  styleMap[`I${kpiValRow}`] = createKpiCardValStyle(colors.cardImagesText);
  styleMap[`J${kpiValRow}`] = createKpiCardValStyle(colors.cardImagesText);

  worksheetData.push([]);

  worksheetData.push([
    "DETAILED CLEANING AUDIT TRAIL & IMAGE EVIDENCE",
    "",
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
  for (let c = 0; c <= 9; c++) {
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
    "Zone Name",
    "Location / Washroom",
    "Start Time",
    "End Time",
    "AI Score (0-10)",
    "Status",
    "Before Images",
    "After Images",
  ];
  worksheetData.push(tableHeaders);
  const tableHeaderRowNum = worksheetData.length;
  tableHeaders.forEach((_, colIdx) => {
    const colLetter = String.fromCharCode(65 + colIdx);
    const align =
      colIdx === 1 || colIdx === 2 || colIdx === 3 ? "left" : "center";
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

  const dataStartRowNum = worksheetData.length + 1;
  data.forEach((task, idx) => {
    const taskInfo = getTaskInfo(task);
    const beforeImages = task.before_photo || [];
    const afterImages = task.after_photo || [];

    const aiScoreNum = Number(task.ai_score);
    if (
      !isNaN(aiScoreNum) &&
      task.ai_score !== null &&
      task.ai_score !== undefined
    ) {
      validScoresSum += aiScoreNum;
      validScoresCount++;
    }

    const beforeText =
      createImageLinksText(beforeImages.slice(0, 6)) || "None";
    const afterText = createImageLinksText(afterImages.slice(0, 6)) || "None";

    const dataRow = [
      idx + 1,
      task.cleaner_name || "N/A",
      task.zone_name || "N/A",
      task.washroom_name || task.washroom_full_name || "N/A",
      formatDateTimeForReport(task.task_start_time),
      formatDateTimeForReport(task.task_end_time),
      !isNaN(aiScoreNum) &&
      task.ai_score !== null &&
      task.ai_score !== undefined
        ? aiScoreNum.toFixed(1)
        : "N/A",
      taskInfo.status,
      beforeText,
      afterText,
    ];

    const rowNum = worksheetData.length + 1;
    worksheetData.push(dataRow);

    const baseRowBg = idx % 2 === 0 ? "FFFFFF" : colors.rowOddBg;
    const cellBorder = {
      left: { style: "thin", color: { rgb: colors.borderColor } },
      right: { style: "thin", color: { rgb: colors.borderColor } },
      top: { style: "thin", color: { rgb: colors.borderColor } },
      bottom: { style: "thin", color: { rgb: colors.borderColor } },
    };

    styleMap[`A${rowNum}`] = {
      font: { name: "Calibri", sz: 9.5 },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: cellBorder,
    };
    styleMap[`B${rowNum}`] = {
      font: { name: "Calibri", sz: 9.5, bold: true },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "left", vertical: "center" },
      border: cellBorder,
    };
    styleMap[`C${rowNum}`] = {
      font: { name: "Calibri", sz: 9.5 },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "left", vertical: "center" },
      border: cellBorder,
    };
    styleMap[`D${rowNum}`] = {
      font: { name: "Calibri", sz: 9.5 },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "left", vertical: "center" },
      border: cellBorder,
    };
    styleMap[`E${rowNum}`] = {
      font: { name: "Calibri", sz: 9 },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: cellBorder,
    };
    styleMap[`F${rowNum}`] = {
      font: { name: "Calibri", sz: 9 },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: cellBorder,
    };

    let scoreBg = baseRowBg;
    let scoreText = "0F172A";
    if (
      !isNaN(aiScoreNum) &&
      task.ai_score !== null &&
      task.ai_score !== undefined
    ) {
      if (aiScoreNum >= 7.5) {
        scoreBg = colors.scoreGreenBg;
        scoreText = colors.scoreGreenText;
      } else if (aiScoreNum >= 6.0) {
        scoreBg = colors.scoreAmberBg;
        scoreText = colors.scoreAmberText;
      } else {
        scoreBg = colors.scoreRedBg;
        scoreText = colors.scoreRedText;
      }
    }
    styleMap[`G${rowNum}`] = {
      font: {
        name: "Calibri",
        sz: 9.5,
        bold: true,
        color: { rgb: scoreText },
      },
      fill: { fgColor: { rgb: scoreBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: cellBorder,
    };

    let statusBg = colors.statusOngoingBg;
    let statusText = colors.statusOngoingText;
    if (taskInfo.status === "COMPLETED") {
      statusBg = colors.statusCompletedBg;
      statusText = colors.statusCompletedText;
    } else if (taskInfo.status === "OVERDUE") {
      statusBg = colors.statusOverdueBg;
      statusText = colors.statusOverdueText;
    } else if (taskInfo.status === "INCOMPLETE") {
      statusBg = colors.statusIncompleteBg;
      statusText = colors.statusIncompleteText;
    }
    styleMap[`H${rowNum}`] = {
      font: { name: "Calibri", sz: 9, bold: true, color: { rgb: statusText } },
      fill: { fgColor: { rgb: statusBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: cellBorder,
    };

    styleMap[`I${rowNum}`] = {
      font: {
        name: "Calibri",
        sz: 9,
        italic: true,
        color: { rgb: beforeImages.length > 0 ? "2563EB" : "94A3B8" },
      },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: cellBorder,
    };

    styleMap[`J${rowNum}`] = {
      font: {
        name: "Calibri",
        sz: 9,
        italic: true,
        color: { rgb: afterImages.length > 0 ? "16A34A" : "94A3B8" },
      },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: cellBorder,
    };
  });

  const overallAvgScore =
    validScoresCount > 0
      ? (validScoresSum / validScoresCount).toFixed(1)
      : "N/A";
  worksheetData.push([
    "TOTALS / OVERALL AVERAGE",
    "",
    "",
    "",
    "",
    `${data.length} Tasks Logged`,
    overallAvgScore,
    `${completedTasks} Completed`,
    `${totalImages} Images Total`,
    "",
  ]);
  const summaryRowNum = worksheetData.length;
  for (let c = 0; c <= 9; c++) {
    const colLetter = String.fromCharCode(65 + c);
    styleMap[`${colLetter}${summaryRowNum}`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 10,
        color: { rgb: colors.bannerText },
      },
      fill: { fgColor: { rgb: colors.bannerBg }, patternType: "solid" },
      alignment: {
        horizontal: c === 0 ? "left" : "center",
        vertical: "center",
      },
      border: {
        top: { style: "medium", color: { rgb: colors.bannerBorderBottom } },
        bottom: { style: "medium", color: { rgb: colors.bannerBorderBottom } },
        left: { style: "thin", color: { rgb: colors.borderColor } },
        right: { style: "thin", color: { rgb: colors.borderColor } },
      },
    };
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(worksheetData);

  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 9 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 9 } },
    { s: { r: metaRow - 1, c: 1 }, e: { r: metaRow - 1, c: 3 } },
    { s: { r: metaRow - 1, c: 5 }, e: { r: metaRow - 1, c: 6 } },
    { s: { r: metaRow - 1, c: 8 }, e: { r: metaRow - 1, c: 9 } },
    { s: { r: kpiBannerRow - 1, c: 0 }, e: { r: kpiBannerRow - 1, c: 9 } },
    { s: { r: kpiHeaderRow - 1, c: 0 }, e: { r: kpiHeaderRow - 1, c: 1 } },
    { s: { r: kpiHeaderRow - 1, c: 2 }, e: { r: kpiHeaderRow - 1, c: 3 } },
    { s: { r: kpiHeaderRow - 1, c: 4 }, e: { r: kpiHeaderRow - 1, c: 5 } },
    { s: { r: kpiHeaderRow - 1, c: 6 }, e: { r: kpiHeaderRow - 1, c: 7 } },
    { s: { r: kpiHeaderRow - 1, c: 8 }, e: { r: kpiHeaderRow - 1, c: 9 } },
    { s: { r: kpiValRow - 1, c: 0 }, e: { r: kpiValRow - 1, c: 1 } },
    { s: { r: kpiValRow - 1, c: 2 }, e: { r: kpiValRow - 1, c: 3 } },
    { s: { r: kpiValRow - 1, c: 4 }, e: { r: kpiValRow - 1, c: 5 } },
    { s: { r: kpiValRow - 1, c: 6 }, e: { r: kpiValRow - 1, c: 7 } },
    { s: { r: kpiValRow - 1, c: 8 }, e: { r: kpiValRow - 1, c: 9 } },
    { s: { r: tableBannerRow - 1, c: 0 }, e: { r: tableBannerRow - 1, c: 9 } },
    { s: { r: summaryRowNum - 1, c: 0 }, e: { r: summaryRowNum - 1, c: 3 } },
    { s: { r: summaryRowNum - 1, c: 8 }, e: { r: summaryRowNum - 1, c: 9 } },
  ];

  ws["!cols"] = [
    { wch: 8 },
    { wch: 22 },
    { wch: 18 },
    { wch: 32 },
    { wch: 22 },
    { wch: 22 },
    { wch: 16 },
    { wch: 16 },
    { wch: 28 },
    { wch: 28 },
  ];

  Object.keys(styleMap).forEach((cellRef) => {
    if (!ws[cellRef]) ws[cellRef] = { t: "s", v: "" };
    ws[cellRef].s = styleMap[cellRef];
  });

  data.forEach((task, dataIndex) => {
    const excelRowIndex = dataStartRowNum + dataIndex;
    const beforeImages = task.before_photo || [];
    const afterImages = task.after_photo || [];

    const beforeCellRef = `I${excelRowIndex}`;
    if (beforeImages.length > 0 && ws[beforeCellRef]) {
      ws[beforeCellRef].l = {
        Target: beforeImages[0],
        Tooltip: "Click to open image evidence",
      };
    }

    const afterCellRef = `J${excelRowIndex}`;
    if (afterImages.length > 0 && ws[afterCellRef]) {
      ws[afterCellRef].l = {
        Target: afterImages[0],
        Tooltip: "Click to open image evidence",
      };
    }
  });

  const imageUrlsData = [["Image URLs Reference"], []];
  data.forEach((task, taskIndex) => {
    const beforeImages = task.before_photo || [];
    const afterImages = task.after_photo || [];

    if (beforeImages.length > 0 || afterImages.length > 0) {
      imageUrlsData.push([
        `Task ${taskIndex + 1} - ${task.cleaner_name || "Unknown"} (${task.washroom_name || "Washroom"})`,
      ]);
      imageUrlsData.push([]);
      if (beforeImages.length > 0) {
        imageUrlsData.push(["Before Images"]);
        beforeImages.forEach((url, idx) => {
          imageUrlsData.push([`Image ${idx + 1}`, url]);
        });
        imageUrlsData.push([]);
      }
      if (afterImages.length > 0) {
        imageUrlsData.push(["After Images"]);
        afterImages.forEach((url, idx) => {
          imageUrlsData.push([`Image ${idx + 1}`, url]);
        });
        imageUrlsData.push([]);
      }
    }
  });

  const wsUrls = XLSX.utils.aoa_to_sheet(imageUrlsData);
  wsUrls["!cols"] = [{ wch: 35 }, { wch: 80 }];

  XLSX.utils.book_append_sheet(wb, ws, "Detailed Report");
  XLSX.utils.book_append_sheet(wb, wsUrls, "Image URLs");

  return workbookToBuffer(wb);
};
