import {
  jsPDF,
  autoTable,
  XLSX,
  formatDuration,
  getTaskInfo,
  pdfToBuffer,
  workbookToBuffer,
} from "./shared.js";

export const exportWashroomReportToPDF = (data = [], metadata = {}) => {
  const doc = new jsPDF("l", "mm", "a4");
  const reportTitle =
    metadata.dynamic_report_name || metadata.report_type || "Washroom Report";
  const isSingleWashroom = metadata.is_single_washroom;

  doc.setFontSize(20);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 58, 138);
  doc.text(reportTitle, 14, 15);

  doc.setDrawColor(30, 58, 138);
  doc.setLineWidth(0.5);
  doc.line(14, 18, 283, 18);

  let currentY = 25;

  const formatDateForReport = (dateString) => {
    if (!dateString) return "N/A";
    const date = new Date(dateString);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}/${month}/${day}`;
  };

  if (isSingleWashroom) {
    autoTable(doc, {
      head: [
        [
          "Organization",
          "Zone/Type",
          "Address",
          "City/State",
          "Date Range",
          "Report Type",
          "Generated On",
        ],
      ],
      body: [
        [
          metadata.organization || "N/A",
          metadata.washroom_type || "N/A",
          metadata.washroom_address || "N/A",
          [metadata.washroom_city, metadata.washroom_state]
            .filter(Boolean)
            .join(", ") || "N/A",
          `${formatDateForReport(metadata.date_range?.start)} to ${formatDateForReport(metadata.date_range?.end)}`,
          reportTitle,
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
    autoTable(doc, {
      head: [["Organization", "Report Type", "Date Range", "Generated On"]],
      body: [
        [
          metadata.organization || "N/A",
          reportTitle,
          `${formatDateForReport(metadata.date_range?.start)} to ${formatDateForReport(metadata.date_range?.end)}`,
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

  if (isSingleWashroom) {
    autoTable(doc, {
      head: [
        [
          "Washroom",
          "Total Cleanings",
          "Completed",
          "Ongoing",
          "Avg Rating",
          "Avg Duration",
        ],
      ],
      body: [
        [
          metadata.washroom_name || "N/A",
          metadata.total_cleanings || 0,
          metadata.completed || 0,
          metadata.ongoing || 0,
          metadata.avg_rating ? Number(metadata.avg_rating).toFixed(1) : "N/A",
          metadata.avg_cleaning_duration
            ? formatDuration(metadata.avg_cleaning_duration)
            : "N/A",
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

    const formatDateTime = (date) => {
      if (!date) return "Ongoing";
      return new Date(date).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });
    };

    const tableData = data.map((cleaning, index) => {
      const taskInfo = cleaning.duration_minutes
        ? getTaskInfo({
            task_start_time: cleaning.start_time,
            task_end_time: cleaning.end_time,
            status: cleaning.status,
          })
        : null;

      const isCompleted =
        String(cleaning.status || "").toLowerCase() === "completed";

      return [
        index + 1,
        cleaning.cleaner_name || "N/A",
        formatDateTime(cleaning.start_time),
        formatDateTime(cleaning.end_time),
        isCompleted
          ? taskInfo
            ? taskInfo.durationDisplay
            : cleaning.duration_minutes
              ? formatDuration(cleaning.duration_minutes)
              : "N/A"
          : "N/A",
        cleaning.rating ? Number(cleaning.rating).toFixed(1) : "N/A",
        taskInfo
          ? taskInfo.status
          : cleaning.status
            ? cleaning.status.toUpperCase()
            : "N/A",
        cleaning.before_image_count || 0,
        cleaning.after_image_count || 0,
      ];
    });

    autoTable(doc, {
      head: [
        [
          "#",
          "Cleaner",
          "Start Time",
          "End Time",
          "Cleaning Time",
          "Rating",
          "Status",
          "Before",
          "After",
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
        4: { halign: "center" },
        5: { halign: "center" },
        6: { halign: "center", fontStyle: "bold" },
        7: { halign: "center" },
        8: { halign: "center" },
      },
      didParseCell: function (cellData) {
        if (cellData.column.index === 6 && cellData.section === "body") {
          const status = cellData.cell.raw;
          if (status === "COMPLETED") {
            cellData.cell.styles.textColor = [22, 163, 74];
            cellData.cell.styles.fillColor = [220, 252, 231];
          } else if (status === "ONGOING") {
            cellData.cell.styles.textColor = [161, 98, 7];
            cellData.cell.styles.fillColor = [254, 249, 195];
          } else if (status === "INCOMPLETE") {
            cellData.cell.styles.textColor = [234, 179, 8];
            cellData.cell.styles.fillColor = [255, 237, 213];
          } else if (status === "OVERDUE") {
            cellData.cell.styles.textColor = [220, 38, 38];
            cellData.cell.styles.fillColor = [254, 226, 226];
          } else if (status === "NO ACTIVITY") {
            cellData.cell.styles.textColor = [71, 85, 105];
            cellData.cell.styles.fillColor = [241, 245, 249];
          }
        }
      },
      margin: { left: 14, right: 14 },
    });
  } else {
    const notCleanedCount = Array.isArray(data)
      ? data.filter((w) => (w.status || "").toLowerCase() === "no_activity").length
      : 0;

    autoTable(doc, {
      head: [["Total Washrooms", "Completed", "Ongoing", "Not Cleaned", "Avg Rating"]],
      body: [
        [
          metadata.total_washrooms || 0,
          metadata.completed || 0,
          metadata.ongoing || 0,
          notCleanedCount,
          metadata.avg_rating ? Number(metadata.avg_rating).toFixed(1) : "N/A",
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

    const formatDateTime = (date) => {
      if (!date) return "No Activity";
      return new Date(date).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });
    };

    const tableData = data.map((washroom, index) => [
      index + 1,
      washroom.name || "N/A",
      washroom.address || "N/A",
      washroom.type || "N/A",
      washroom.cleaner_name || "No Activity",
      washroom.avg_rating ? Number(washroom.avg_rating).toFixed(1) : "N/A",
      washroom.status === "no_activity"
        ? "NO ACTIVITY"
        : washroom.status
          ? washroom.status.toUpperCase()
          : "NO ACTIVITY",
      washroom.image_count || 0,
      formatDateTime(washroom.last_cleaned_on),
    ]);

    autoTable(doc, {
      head: [
        [
          "#",
          "Washroom",
          "Address",
          "Type",
          "Cleaner",
          "Avg Rating",
          "Status",
          "Images",
          "Last Activity",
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
        cellPadding: 2,
        overflow: "linebreak",
        valign: "top",
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { halign: "center", cellWidth: 8 },
        1: { halign: "left", overflow: "linebreak" },
        2: { halign: "left", overflow: "linebreak" },
        3: { halign: "left", overflow: "linebreak" },
        4: { halign: "left", overflow: "linebreak" },
        5: { halign: "center" },
        6: { halign: "center" },
        7: { halign: "center" },
        8: { halign: "left", overflow: "linebreak" },
      },
      didParseCell: function (cellData) {
        if (cellData.column.index === 6 && cellData.section === "body") {
          const status = cellData.cell.raw;
          if (status === "COMPLETED") {
            cellData.cell.styles.textColor = [22, 163, 74];
            cellData.cell.styles.fillColor = [220, 252, 231];
          } else if (status === "ONGOING") {
            cellData.cell.styles.textColor = [161, 98, 7];
            cellData.cell.styles.fillColor = [254, 249, 195];
          } else if (status === "INCOMPLETE") {
            cellData.cell.styles.textColor = [234, 179, 8];
            cellData.cell.styles.fillColor = [255, 237, 213];
          } else if (status === "OVERDUE") {
            cellData.cell.styles.textColor = [220, 38, 38];
            cellData.cell.styles.fillColor = [254, 226, 226];
          } else if (status === "NO ACTIVITY") {
            cellData.cell.styles.textColor = [71, 85, 105];
            cellData.cell.styles.fillColor = [241, 245, 249];
          }
        }
      },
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

export const exportWashroomReportToExcel = (data = [], metadata = {}) => {
  const isSingleWashroom = metadata.is_single_washroom;
  const reportTitle =
    metadata.dynamic_report_name ||
    metadata.report_type ||
    (isSingleWashroom ? "Washroom Cleaning Report" : "All Washrooms Report");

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

  const numCols = 10;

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

  const subText = isSingleWashroom
    ? `Washroom Cleaning History & Hygiene Audit | Generated on: ${formattedGeneratedOn}`
    : `Comprehensive Washroom Performance & Facility Audit | Generated on: ${formattedGeneratedOn}`;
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
  if (isSingleWashroom) {
    metaRow[0] = "WASHROOM";
    metaRow[1] = metadata.washroom_name || "N/A";
    metaRow[4] = "ZONE / TYPE";
    metaRow[5] = metadata.washroom_type || "N/A";
    metaRow[6] = "DATE RANGE";
    metaRow[7] = dateRangeDisplay;
    metaRow[8] = "ORGANIZATION";
    metaRow[9] = metadata.organization || "N/A";
  } else {
    metaRow[0] = "ORGANIZATION";
    metaRow[2] = metadata.organization || "N/A";
    metaRow[5] = "DATE RANGE";
    metaRow[6] = dateRangeDisplay;
    metaRow[8] = "REPORT TYPE";
    metaRow[9] = reportTitle;
  }
  worksheetData.push(metaRow);

  for (let c = 0; c < numCols; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}4`] = valStyle;
  }
  if (isSingleWashroom) {
    styleMap["A4"] = labelStyle;
    styleMap["E4"] = labelStyle;
    styleMap["G4"] = labelStyle;
    styleMap["I4"] = labelStyle;
  } else {
    styleMap["A4"] = labelStyle;
    styleMap["B4"] = labelStyle;
    styleMap["F4"] = labelStyle;
    styleMap["I4"] = labelStyle;
  }

  worksheetData.push([]);

  const banner1 = Array(numCols).fill("");
  banner1[0] = "EXECUTIVE SUMMARY & OPERATIONAL METRICS";
  worksheetData.push(banner1);
  for (let c = 0; c < numCols; c++) {
    const col = String.fromCharCode(65 + c);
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

  const totalItems = isSingleWashroom
    ? metadata.total_cleanings || data?.length || 0
    : metadata.total_washrooms || data?.length || 0;

  const completedCleanings = metadata.completed || 0;
  const ongoingCleanings = metadata.ongoing || 0;
  const avgHygieneRating = metadata.avg_rating
    ? Number(metadata.avg_rating).toFixed(1)
    : "0.0";
  const avgCleaningDuration = metadata.avg_cleaning_duration
    ? `${Math.round(metadata.avg_cleaning_duration)} min`
    : "0 min";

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
  kpiRow1[0] = isSingleWashroom ? "Total Cleanings" : "Total Washrooms";
  kpiRow1[2] = "Completed Cleanings";
  kpiRow1[4] = "Ongoing Cleanings";
  kpiRow1[6] = "Avg Hygiene Rating";
  kpiRow1[8] = isSingleWashroom ? "Avg Duration" : "Total Cleanings";
  worksheetData.push(kpiRow1);

  const kpiRow2 = Array(numCols).fill("");
  kpiRow2[0] = totalItems;
  kpiRow2[2] = completedCleanings;
  kpiRow2[4] = ongoingCleanings;
  kpiRow2[6] = avgHygieneRating;
  kpiRow2[8] = isSingleWashroom
    ? avgCleaningDuration
    : (metadata.total_cleanings ?? completedCleanings + ongoingCleanings);
  worksheetData.push(kpiRow2);

  for (let c = 0; c < numCols; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}7`] = kpiLabelStyle;
  }
  for (let c = 0; c < 2; c++)
    styleMap[`${String.fromCharCode(65 + c)}8`] = createKpiCardValStyle(
      colors.cardTotalText,
    );
  for (let c = 2; c < 4; c++)
    styleMap[`${String.fromCharCode(65 + c)}8`] = createKpiCardValStyle(
      colors.cardCompletedText,
    );
  for (let c = 4; c < 6; c++)
    styleMap[`${String.fromCharCode(65 + c)}8`] = createKpiCardValStyle(
      colors.cardOngoingText,
    );
  for (let c = 6; c < 8; c++)
    styleMap[`${String.fromCharCode(65 + c)}8`] = createKpiCardValStyle(
      colors.cardScoreText,
    );
  for (let c = 8; c < 10; c++)
    styleMap[`${String.fromCharCode(65 + c)}8`] = createKpiCardValStyle(
      colors.cardDurationText,
    );

  worksheetData.push([]);

  const banner2 = Array(numCols).fill("");
  banner2[0] = isSingleWashroom
    ? "WASHROOM CLEANING ACTIVITY LOGS & AUDIT TRAIL"
    : "WASHROOM INVENTORY & PERFORMANCE AUDIT TRAIL";
  worksheetData.push(banner2);
  for (let c = 0; c < numCols; c++) {
    const col = String.fromCharCode(65 + c);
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

  const tableHeaders = isSingleWashroom
    ? [
        "Sr. No.",
        "Cleaner Name",
        "Phone",
        "Start Time",
        "End Time",
        "Duration (min)",
        "Rating",
        "Status",
        "Before Images",
        "After Images",
      ]
    : [
        "Sr. No.",
        "Washroom Name",
        "Address",
        "City",
        "Type",
        "Cleaner",
        "Avg Rating",
        "Status",
        "Total Images",
        "Last Activity",
      ];

  worksheetData.push(tableHeaders);
  for (let c = 0; c < numCols; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}11`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 10.5,
        color: { rgb: colors.tableHeaderText },
      },
      fill: { fgColor: { rgb: colors.tableHeaderBg }, patternType: "solid" },
      alignment: {
        horizontal: c === 0 || c >= 6 ? "center" : "left",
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

  const formatDateTime = (date) => {
    if (!date) return "Ongoing";
    try {
      return new Date(date).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });
    } catch {
      return String(date);
    }
  };

  const getScoreStyle = (scoreVal, bgOdd) => {
    const num = parseFloat(scoreVal);
    if (isNaN(num)) {
      return createCellStyle(
        bgOdd ? colors.rowOddBg : "FFFFFF",
        "64748B",
        false,
        "center",
      );
    }
    if (num >= 8)
      return createCellStyle(
        colors.scoreHighBg,
        colors.scoreHighText,
        true,
        "center",
      );
    if (num >= 6)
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

  const getStatusStyle = (statusVal) => {
    const s = String(statusVal || "").toUpperCase();
    if (s.includes("COMPLETED"))
      return createCellStyle(
        colors.statusCompletedBg,
        colors.statusCompletedText,
        true,
        "center",
      );
    if (s.includes("OVERDUE") || s.includes("FAILED"))
      return createCellStyle(
        colors.statusOverdueBg,
        colors.statusOverdueText,
        true,
        "center",
      );
    if (s.includes("ONGOING"))
      return createCellStyle(
        colors.statusOngoingBg,
        colors.statusOngoingText,
        true,
        "center",
      );
    if (s.includes("INCOMPLETE"))
      return createCellStyle(
        colors.statusIncompleteBg,
        colors.statusIncompleteText,
        true,
        "center",
      );
    return createCellStyle("F1F5F9", "475569", true, "center");
  };

  (data || []).forEach((row, idx) => {
    const rowNum = 12 + idx;
    const isOdd = idx % 2 === 1;
    const bg = isOdd ? colors.rowOddBg : "FFFFFF";

    let dataRow = [];
    if (isSingleWashroom) {
      dataRow = [
        idx + 1,
        row.cleaner_name || "N/A",
        row.cleaner_phone || "N/A",
        formatDateTime(row.start_time),
        formatDateTime(row.end_time),
        row.duration_minutes !== undefined && row.duration_minutes !== null
          ? row.duration_minutes
          : 0,
        row.rating ? Number(row.rating).toFixed(1) : "N/A",
        row.status ? row.status.toUpperCase() : "N/A",
        row.before_image_count || 0,
        row.after_image_count || 0,
      ];
    } else {
      dataRow = [
        idx + 1,
        row.name || "N/A",
        row.address || "N/A",
        row.city || "N/A",
        row.type || "N/A",
        row.cleaner_name || "No Activity",
        row.avg_rating ? Number(row.avg_rating).toFixed(1) : "N/A",
        row.status === "no_activity"
          ? "NO ACTIVITY"
          : row.status
            ? row.status.toUpperCase()
            : "NO ACTIVITY",
        row.image_count || 0,
        row.last_cleaned_on
          ? formatDateTime(row.last_cleaned_on)
          : "No Activity",
      ];
    }

    worksheetData.push(dataRow);

    for (let c = 0; c < numCols; c++) {
      const col = String.fromCharCode(65 + c);
      const cellRef = `${col}${rowNum}`;

      if (c === 0) {
        styleMap[cellRef] = createCellStyle(bg, "64748B", false, "center");
      } else if (c === 6) {
        styleMap[cellRef] = getScoreStyle(dataRow[c], isOdd);
      } else if (c === 7) {
        styleMap[cellRef] = getStatusStyle(dataRow[c]);
      } else if (isSingleWashroom && (c === 5 || c === 8 || c === 9)) {
        styleMap[cellRef] = createCellStyle(bg, "0F172A", false, "center");
      } else if (!isSingleWashroom && c === 8) {
        styleMap[cellRef] = createCellStyle(bg, "0F172A", false, "center");
      } else {
        styleMap[cellRef] = createCellStyle(bg, "0F172A", false, "left");
      }
    }
  });

  const summaryRowNum = 12 + (data?.length || 0);
  const summaryRow = Array(numCols).fill("");
  summaryRow[0] = "TOTAL";
  summaryRow[1] = isSingleWashroom
    ? `${data?.length || 0} Cleaning Records`
    : `${data?.length || 0} Washrooms`;
  summaryRow[6] = avgHygieneRating;
  worksheetData.push(summaryRow);

  for (let c = 0; c < numCols; c++) {
    const col = String.fromCharCode(65 + c);
    styleMap[`${col}${summaryRowNum}`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 10,
        color: { rgb: colors.summaryText },
      },
      fill: { fgColor: { rgb: colors.summaryBg }, patternType: "solid" },
      alignment: {
        horizontal: c === 0 || c >= 6 ? "center" : "left",
        vertical: "center",
      },
      border: {
        top: { style: "thin", color: { rgb: colors.summaryBorder } },
        bottom: { style: "double", color: { rgb: colors.summaryBorder } },
        left: { style: "thin", color: { rgb: colors.summaryBorder } },
        right: { style: "thin", color: { rgb: colors.summaryBorder } },
      },
    };
  }

  const merges = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: numCols - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: numCols - 1 } },
    { s: { r: 5, c: 0 }, e: { r: 5, c: numCols - 1 } },
    { s: { r: 9, c: 0 }, e: { r: 9, c: numCols - 1 } },
    { s: { r: 6, c: 0 }, e: { r: 6, c: 1 } },
    { s: { r: 7, c: 0 }, e: { r: 7, c: 1 } },
    { s: { r: 6, c: 2 }, e: { r: 6, c: 3 } },
    { s: { r: 7, c: 2 }, e: { r: 7, c: 3 } },
    { s: { r: 6, c: 4 }, e: { r: 6, c: 5 } },
    { s: { r: 7, c: 4 }, e: { r: 7, c: 5 } },
    { s: { r: 6, c: 6 }, e: { r: 6, c: 7 } },
    { s: { r: 7, c: 6 }, e: { r: 7, c: 7 } },
    { s: { r: 6, c: 8 }, e: { r: 6, c: 9 } },
    { s: { r: 7, c: 8 }, e: { r: 7, c: 9 } },
  ];

  if (isSingleWashroom) {
    merges.push({ s: { r: 3, c: 1 }, e: { r: 3, c: 3 } });
  } else {
    merges.push(
      { s: { r: 3, c: 0 }, e: { r: 3, c: 1 } },
      { s: { r: 3, c: 2 }, e: { r: 3, c: 4 } },
      { s: { r: 3, c: 6 }, e: { r: 3, c: 7 } },
    );
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(worksheetData);
  ws["!merges"] = merges;

  Object.keys(styleMap).forEach((cellRef) => {
    if (!ws[cellRef]) ws[cellRef] = {};
    ws[cellRef].s = styleMap[cellRef];
  });

  ws["!cols"] = isSingleWashroom
    ? [
        { wch: 8 },
        { wch: 22 },
        { wch: 16 },
        { wch: 22 },
        { wch: 22 },
        { wch: 15 },
        { wch: 12 },
        { wch: 15 },
        { wch: 14 },
        { wch: 14 },
      ]
    : [
        { wch: 8 },
        { wch: 28 },
        { wch: 32 },
        { wch: 16 },
        { wch: 16 },
        { wch: 22 },
        { wch: 14 },
        { wch: 15 },
        { wch: 15 },
        { wch: 26 },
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
  for (let i = 0; i < (data?.length || 0); i++) {
    rowHeights.push({ hpt: 22 });
  }
  rowHeights.push({ hpt: 26 });
  ws["!rows"] = rowHeights;

  XLSX.utils.book_append_sheet(
    wb,
    ws,
    isSingleWashroom ? "Single Washroom" : "All Washrooms",
  );
  return workbookToBuffer(wb);
};
