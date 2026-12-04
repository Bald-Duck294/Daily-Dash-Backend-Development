import {
  jsPDF,
  autoTable,
  XLSX,
  addLogosToHeader,
  addLogosToAllPages,
  formatViolDate,
  formatReportDateOnly,
  drawIndustrialHeaderTitle,
  drawPdfKpiCard,
  pdfToBuffer,
  workbookToBuffer,
} from "./shared.js";

const buildAttendanceMatrix = (data = [], metadata = {}) => {
  let dateColumns = [...(metadata?.date_columns || [])];
  if (
    dateColumns.length === 0 &&
    metadata?.date_range?.start &&
    metadata?.date_range?.end
  ) {
    let curr = new Date(metadata.date_range.start);
    const endD = new Date(metadata.date_range.end);
    while (curr <= endD) {
      const dStr = curr.toISOString().split("T")[0];
      const dayName = curr.toLocaleDateString("en-US", {
        weekday: "short",
        timeZone: "UTC",
      });
      const dayNum = String(curr.getUTCDate()).padStart(2, "0");
      dateColumns.push({
        date: dStr,
        label: `${dayName}-${dayNum}`,
        dayName,
        dayNum,
      });
      curr.setUTCDate(curr.getUTCDate() + 1);
    }
  }

  let matrixRows = metadata?.matrix || [];
  if (matrixRows.length === 0) {
    if (data && data.length > 0 && data[0].attendance_map) {
      matrixRows = data;
    } else {
      const groups = {};
      (data || []).forEach((r) => {
        const cId = r.cleaner_id || r.cleaner_name;
        if (!groups[cId]) {
          groups[cId] = {
            cleaner_id: cId,
            cleaner_name: r.cleaner_name || r.employee_name || "Unknown",
            cleaner_phone: r.cleaner_phone || "-",
            company_name: metadata?.organization || "N/A",
            assigned_locations:
              (r.assigned_locations || []).join(", ") ||
              r.site_beat ||
              "Unassigned",
            days_present: 0,
            attendance_map: {},
          };
        }
        const isPresent =
          r.status?.toLowerCase() === "present" || r.code === "P";
        const code = isPresent ? "P" : "A";
        if (isPresent) groups[cId].days_present += 1;
        groups[cId].attendance_map[r.date] = { code };
      });
      matrixRows = Object.values(groups);
    }
  }

  return { dateColumns, matrixRows };
};

export const exportAttendanceReportToPDF = (data = [], metadata = {}) => {
  const doc = new jsPDF("l", "mm", "a4");

  addLogosToHeader(doc);

  drawIndustrialHeaderTitle(
    doc,
    "CLEANER ATTENDANCE REPORT",
    "Daily Workforce Attendance & Shift Compliance Audit (P: Present, A: Absent)",
    "WORKFORCE ATTENDANCE AUDIT",
  );

  const { dateColumns, matrixRows } = buildAttendanceMatrix(data, metadata);

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.roundedRect(14, 25, 269, 14, 1.5, 1.5, "FD");

  doc.setFontSize(7.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(71, 85, 105);
  doc.text("ORGANIZATION:", 18, 31);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text(metadata?.organization || "N/A", 52, 31);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(71, 85, 105);
  doc.text("TOTAL CLEANERS:", 18, 36);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text(
    `${metadata?.total_cleaners || matrixRows.length} Active Cleaners`,
    52,
    36,
  );

  doc.setFont("helvetica", "bold");
  doc.setTextColor(71, 85, 105);
  doc.text("AUDIT PERIOD:", 155, 31);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text(
    `${formatReportDateOnly(metadata?.date_range?.start)} to ${formatReportDateOnly(metadata?.date_range?.end)}`,
    185,
    31,
  );

  doc.setFont("helvetica", "bold");
  doc.setTextColor(71, 85, 105);
  doc.text("GENERATED ON:", 155, 36);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text(formatViolDate(metadata?.generated_on || Date.now()), 185, 36);

  const cardW = 87;
  const cardH = 16;
  const gap = 4;
  const cardY = 42;

  const totalAuditDays = dateColumns.length;
  const totalEmployees = matrixRows.length;
  const totalShifts =
    metadata?.total_man_days ?? totalEmployees * (totalAuditDays || 1);
  const presentCount =
    metadata?.total_present ??
    matrixRows.reduce(
      (acc, r) => acc + (r.days_present ?? r.days_worked ?? 0),
      0,
    );
  const rateStr =
    metadata?.overall_attendance_rate ||
    (totalShifts > 0
      ? `${((presentCount / totalShifts) * 100).toFixed(1)}%`
      : "0.0%");

  drawPdfKpiCard(
    doc,
    14,
    cardY,
    cardW,
    cardH,
    "Cleaners",
    String(totalEmployees),
    "Active roster",
    [248, 250, 252],
    [226, 232, 240],
    [71, 85, 105],
    [15, 23, 42],
  );
  drawPdfKpiCard(
    doc,
    14 + (cardW + gap),
    cardY,
    cardW,
    cardH,
    "Audit Days",
    String(totalAuditDays),
    "Calendar window",
    [239, 246, 255],
    [191, 219, 254],
    [29, 78, 216],
    [29, 78, 216],
  );
  drawPdfKpiCard(
    doc,
    14 + (cardW + gap) * 2,
    cardY,
    cardW,
    cardH,
    "Compliance Rate",
    rateStr,
    "Present vs Total",
    [238, 242, 255],
    [199, 210, 254],
    [67, 56, 202],
    [67, 56, 202],
  );

  doc.setFontSize(9);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 41, 59);
  doc.text(
    `Cleaner Attendance Matrix (${matrixRows.length} Cleaners, ${dateColumns.length} Days)`,
    10,
    63,
  );

  const tableHeaders = [
    [
      "Sr",
      "Cleaner Name",
      "Assigned Washrooms",
      "Days",
      "Rate",
      ...dateColumns.map((col) => {
        const dShort = (col.dayName || "").slice(0, 1);
        return dShort ? `${dShort}\n${col.dayNum}` : col.dayNum;
      }),
    ],
  ];

  const tableBody = matrixRows.map((row, idx) => {
    const cleanerName = row.cleaner_name || row.employee_name || "-";
    const assignedLocs =
      row.assigned_locations || row.site_beat || "Unassigned";
    const daysPresent = row.days_present ?? row.days_worked ?? 0;
    const attRate =
      totalAuditDays > 0
        ? `${((daysPresent / totalAuditDays) * 100).toFixed(0)}%`
        : "0%";

    const dayCells = dateColumns.map((col) => {
      const cellData = row.attendance_map?.[col.date];
      const isPresent =
        cellData?.code === "P" || cellData?.status?.toLowerCase() === "present";
      return isPresent ? "P" : "A";
    });

    return [
      idx + 1,
      cleanerName,
      assignedLocs,
      daysPresent,
      attRate,
      ...dayCells,
    ];
  });

  const usableWidth = 277;
  const fixedColsWidth = 7 + 34 + 44 + 11 + 11;
  const remainingWidth = usableWidth - fixedColsWidth;
  const dayColWidth = remainingWidth / Math.max(dateColumns.length, 1);

  const columnStyles = {
    0: { cellWidth: 7, halign: "center" },
    1: { cellWidth: 34, fontStyle: "bold", overflow: "linebreak" },
    2: { cellWidth: 44, overflow: "linebreak" },
    3: { cellWidth: 11, halign: "center", fontStyle: "bold" },
    4: { cellWidth: 11, halign: "center" },
  };

  dateColumns.forEach((_, cIdx) => {
    columnStyles[5 + cIdx] = {
      cellWidth: dayColWidth,
      halign: "center",
      cellPadding: { top: 1.5, bottom: 1.5, left: 0.4, right: 0.4 },
    };
  });

  autoTable(doc, {
    head: tableHeaders,
    body: tableBody,
    startY: 66,
    theme: "grid",
    headStyles: {
      fillColor: [37, 99, 235],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 6,
      halign: "center",
      valign: "middle",
      cellPadding: { top: 1.5, bottom: 1.5, left: 0.5, right: 0.5 },
      lineColor: [30, 64, 175],
      lineWidth: 0.2,
    },
    bodyStyles: {
      fontSize: 6,
      cellPadding: { top: 1.5, bottom: 1.5, left: 1, right: 1 },
      textColor: [30, 41, 59],
      valign: "middle",
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles,
    margin: { left: 10, right: 10 },
    didParseCell: (hookData) => {
      if (hookData.section === "body" && hookData.column.index >= 5) {
        const val = String(hookData.cell.raw || "");
        if (val === "P") {
          hookData.cell.styles.textColor = [21, 128, 61];
          hookData.cell.styles.fontStyle = "bold";
        } else if (val === "A") {
          hookData.cell.styles.textColor = [225, 29, 72];
          hookData.cell.styles.fontStyle = "bold";
        }
      }
    },
  });

  const finalY = doc.lastAutoTable ? doc.lastAutoTable.finalY : 150;
  let y = finalY + 4;
  if (y + 18 > doc.internal.pageSize.height - 12) {
    doc.addPage();
    y = 16;
  }

  const boxWidth = doc.internal.pageSize.width - 28;
  const boxHeight = 15;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.roundedRect(14, y, boxWidth, boxHeight, 2, 2, "FD");

  doc.setFontSize(7.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text("CLEANER ATTENDANCE RECONCILIATION & AUDIT SUMMARY", 18, y + 5);

  doc.setFontSize(7);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Audit Window: ${totalAuditDays} Days    |    Active Cleaners: ${matrixRows.length}    |    Compliance Rate: ${rateStr}`,
    18,
    y + 10.5,
  );

  const badgeWidth = 65;
  const badgeHeight = 11;
  const badgeX = 14 + boxWidth - badgeWidth - 2;
  const badgeY = y + 2;

  doc.setFillColor(16, 185, 129);
  doc.roundedRect(badgeX, badgeY, badgeWidth, badgeHeight, 1.5, 1.5, "F");

  doc.setFontSize(6);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(236, 253, 245);
  doc.text("COMPLIANCE RATE", badgeX + badgeWidth / 2, badgeY + 4, {
    align: "center",
  });

  doc.setFontSize(9.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(255, 255, 255);
  doc.text(rateStr, badgeX + badgeWidth / 2, badgeY + 9, { align: "center" });

  addLogosToAllPages(doc);
  return pdfToBuffer(doc);
};

export const exportAttendanceReportToExcel = (data = [], metadata = {}) => {
  const wb = XLSX.utils.book_new();

  const getColLetter = (colIndex) => {
    let temp = colIndex;
    let letter = "";
    while (temp >= 0) {
      letter = String.fromCharCode((temp % 26) + 65) + letter;
      temp = Math.floor(temp / 26) - 1;
    }
    return letter;
  };

  const { dateColumns, matrixRows } = buildAttendanceMatrix(data, metadata);

  const getDateRangeDisplay = () => {
    let startDate = metadata?.date_range?.start;
    let endDate = metadata?.date_range?.end;

    const isInvalid = (val) =>
      !val || val === "Beginning" || val === "Now" || val === "N/A";

    if (
      (isInvalid(startDate) || isInvalid(endDate)) &&
      dateColumns.length > 0
    ) {
      if (isInvalid(startDate)) startDate = dateColumns[0].date;
      if (isInvalid(endDate))
        endDate = dateColumns[dateColumns.length - 1].date;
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

  const totalAuditDays = dateColumns.length;
  const totalEmployees = matrixRows.length;
  const totalShifts =
    metadata?.total_man_days ?? totalEmployees * (totalAuditDays || 1);
  const presentCount =
    metadata?.total_present ??
    matrixRows.reduce(
      (acc, r) => acc + (r.days_present ?? r.days_worked ?? 0),
      0,
    );
  const absentCount =
    metadata?.total_absent ?? Math.max(0, totalShifts - presentCount);
  const rateStr =
    metadata?.overall_attendance_rate ||
    (totalShifts > 0
      ? `${((presentCount / totalShifts) * 100).toFixed(1)}%`
      : "0.0%");

  const dailyPresent = {};
  const dailyAbsent = {};
  dateColumns.forEach((col) => {
    dailyPresent[col.date] = 0;
    dailyAbsent[col.date] = 0;
    matrixRows.forEach((r) => {
      const isP =
        r.attendance_map?.[col.date]?.code === "P" ||
        r.attendance_map?.[col.date]?.status?.toLowerCase() === "present";
      if (isP) dailyPresent[col.date]++;
      else dailyAbsent[col.date]++;
    });
  });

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
    cardPresentText: "16A34A",
    cardAbsentText: "DC2626",
    cardRateText: "2563EB",
    tableHeaderBg: "334155",
    tableHeaderText: "FFFFFF",
    borderColor: "E2E8F0",
    rowOddBg: "F8FAFC",
    presentBg: "DCFCE7",
    presentText: "166534",
    absentBg: "FEE2E2",
    absentText: "991B1B",
    tierHighBg: "DCFCE7",
    tierHighText: "166534",
    tierModBg: "FEF3C7",
    tierModText: "92400E",
    tierLowBg: "FEE2E2",
    tierLowText: "991B1B",
  };

  const totalCols = Math.max(6 + dateColumns.length, 6);
  const lastColIdx = totalCols - 1;

  const styleMap = {};
  const worksheetData = [];

  const titleRow = new Array(totalCols).fill("");
  titleRow[0] = "CLEANER WORKFORCE ATTENDANCE REPORT";
  worksheetData.push(titleRow);
  for (let c = 0; c <= lastColIdx; c++) {
    const col = getColLetter(c);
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
  const subRow = new Array(totalCols).fill("");
  subRow[0] = `Comprehensive Workforce Attendance Matrix & Shift Compliance Audit | Generated on: ${genDateStr}`;
  worksheetData.push(subRow);
  for (let c = 0; c <= lastColIdx; c++) {
    const col = getColLetter(c);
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

  const metaRowData = new Array(totalCols).fill("");
  metaRowData[0] = "ORGANIZATION";
  metaRowData[1] = metadata.organization || "N/A";
  if (totalCols >= 6) {
    metaRowData[3] = "AUDIT PERIOD";
    metaRowData[4] = dateRangeDisplay;
  }
  if (totalCols >= 8) {
    metaRowData[6] = "REPORT TYPE";
    metaRowData[7] = "Attendance Matrix";
  }
  worksheetData.push(metaRowData);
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

  for (let c = 0; c <= lastColIdx; c++) {
    const col = getColLetter(c);
    styleMap[`${col}${metaRow}`] =
      c === 0 || c === 3 || c === 6 ? labelStyle : valStyle;
  }

  worksheetData.push([]);

  const kpiBannerData = new Array(totalCols).fill("");
  kpiBannerData[0] =
    "EXECUTIVE WORKFORCE ATTENDANCE SUMMARY & COMPLIANCE METRICS";
  worksheetData.push(kpiBannerData);
  const kpiBannerRow = worksheetData.length;
  for (let c = 0; c <= lastColIdx; c++) {
    const col = getColLetter(c);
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

  const kpiHdrData = new Array(totalCols).fill("");
  const kpiValData = new Array(totalCols).fill("");

  kpiHdrData[0] = "Active Cleaners";
  kpiValData[0] = totalEmployees;
  kpiHdrData[1] = "Audit Window";
  kpiValData[1] = `${totalAuditDays} Day${totalAuditDays !== 1 ? "s" : ""}`;
  kpiHdrData[2] = "Present Shifts (P)";
  kpiValData[2] = presentCount;
  kpiHdrData[3] = "Absent Shifts (A)";
  kpiValData[3] = absentCount;
  kpiHdrData[4] = "Attendance Rate";
  kpiValData[4] = rateStr;

  worksheetData.push(kpiHdrData);
  const kpiHdrRow = worksheetData.length;
  worksheetData.push(kpiValData);
  const kpiValRow = worksheetData.length;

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

  const createKpiValStyle = (textColor) => ({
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

  for (let c = 0; c <= lastColIdx; c++) {
    const col = getColLetter(c);
    styleMap[`${col}${kpiHdrRow}`] = kpiHdrStyle;
    let textColor = colors.cardTotalText;
    if (c === 2) textColor = colors.cardPresentText;
    if (c === 3) textColor = colors.cardAbsentText;
    if (c === 4) textColor = colors.cardRateText;
    styleMap[`${col}${kpiValRow}`] = createKpiValStyle(textColor);
  }

  worksheetData.push([]);

  const sectionBannerData = new Array(totalCols).fill("");
  sectionBannerData[0] =
    "DAILY WORKFORCE ATTENDANCE MATRIX (P: PRESENT | A: ABSENT)";
  worksheetData.push(sectionBannerData);
  const tableBannerRow = worksheetData.length;
  for (let c = 0; c <= lastColIdx; c++) {
    const col = getColLetter(c);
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
    "Phone",
    "Assigned Washrooms",
    "Days Present",
    "Attendance Rate",
    ...dateColumns.map((col) => col.label),
  ];
  worksheetData.push(tableHeaders);
  const tableHeaderRowNum = worksheetData.length;

  tableHeaders.forEach((_, colIdx) => {
    const colLetter = getColLetter(colIdx);
    const align = colIdx === 1 || colIdx === 3 ? "left" : "center";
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

  matrixRows.forEach((row, idx) => {
    const cleanerName = row.cleaner_name || row.employee_name || "-";
    const phone = row.cleaner_phone || "-";
    const assignedWashrooms =
      row.assigned_locations || row.site_beat || "Unassigned";
    const daysPresent = row.days_present ?? row.days_worked ?? 0;
    const attRate =
      totalAuditDays > 0
        ? `${((daysPresent / totalAuditDays) * 100).toFixed(0)}%`
        : "0%";

    const dayCells = dateColumns.map((col) => {
      const cellData = row.attendance_map?.[col.date];
      const isPresent =
        cellData?.code === "P" || cellData?.status?.toLowerCase() === "present";
      return isPresent ? "P" : "A";
    });

    const dataRow = [
      idx + 1,
      cleanerName,
      phone,
      assignedWashrooms,
      daysPresent,
      attRate,
      ...dayCells,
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
      font: { name: "Calibri", sz: 9 },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: cellBorder,
    };
    styleMap[`D${rowNum}`] = {
      font: { name: "Calibri", sz: 9 },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "left", vertical: "center", wrapText: true },
      border: cellBorder,
    };
    styleMap[`E${rowNum}`] = {
      font: {
        name: "Calibri",
        sz: 9.5,
        bold: true,
        color: {
          rgb: daysPresent > 0 ? colors.presentText : colors.absentText,
        },
      },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: cellBorder,
    };

    const attRateNum = parseFloat(attRate);
    let rateColor = colors.absentText;
    if (attRateNum >= 75) rateColor = colors.presentText;
    else if (attRateNum >= 50) rateColor = "92400E";

    styleMap[`F${rowNum}`] = {
      font: { name: "Calibri", sz: 9.5, bold: true, color: { rgb: rateColor } },
      fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
      alignment: { horizontal: "center", vertical: "center" },
      border: cellBorder,
    };

    dayCells.forEach((cellVal, cIdx) => {
      const colLetter = getColLetter(6 + cIdx);
      const isP = cellVal === "P";
      styleMap[`${colLetter}${rowNum}`] = {
        font: {
          name: "Calibri",
          sz: 9.5,
          bold: true,
          color: { rgb: isP ? colors.presentText : colors.absentText },
        },
        fill: {
          fgColor: { rgb: isP ? colors.presentBg : colors.absentBg },
          patternType: "solid",
        },
        alignment: { horizontal: "center", vertical: "center" },
        border: cellBorder,
      };
    });
  });

  const summaryRowPresent = [
    "DAILY PRESENT SHIFTS (P)",
    "",
    "",
    "",
    presentCount,
    rateStr,
    ...dateColumns.map((col) => dailyPresent[col.date]),
  ];
  worksheetData.push(summaryRowPresent);
  const rowNumPres = worksheetData.length;

  const summaryRowAbsent = [
    "DAILY ABSENT SHIFTS (A)",
    "",
    "",
    "",
    absentCount,
    "-",
    ...dateColumns.map((col) => dailyAbsent[col.date]),
  ];
  worksheetData.push(summaryRowAbsent);
  const rowNumAbs = worksheetData.length;

  const summaryRowRate = [
    "DAILY ATTENDANCE COMPLIANCE %",
    "",
    "",
    "",
    presentCount,
    rateStr,
    ...dateColumns.map((col) =>
      totalEmployees > 0
        ? `${((dailyPresent[col.date] / totalEmployees) * 100).toFixed(0)}%`
        : "0%",
    ),
  ];
  worksheetData.push(summaryRowRate);
  const rowNumRate = worksheetData.length;

  for (let c = 0; c <= lastColIdx; c++) {
    const colLetter = getColLetter(c);
    styleMap[`${colLetter}${rowNumPres}`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 9.5,
        color: { rgb: colors.presentText },
      },
      fill: { fgColor: { rgb: "F0FDF4" }, patternType: "solid" },
      alignment: {
        horizontal: c === 0 ? "left" : "center",
        vertical: "center",
      },
      border: {
        top: { style: "medium", color: { rgb: colors.bannerBorderBottom } },
        bottom: { style: "thin", color: { rgb: colors.borderColor } },
        left: { style: "thin", color: { rgb: colors.borderColor } },
        right: { style: "thin", color: { rgb: colors.borderColor } },
      },
    };
    styleMap[`${colLetter}${rowNumAbs}`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 9.5,
        color: { rgb: colors.absentText },
      },
      fill: { fgColor: { rgb: "FEF2F2" }, patternType: "solid" },
      alignment: {
        horizontal: c === 0 ? "left" : "center",
        vertical: "center",
      },
      border: {
        top: { style: "thin", color: { rgb: colors.borderColor } },
        bottom: { style: "thin", color: { rgb: colors.borderColor } },
        left: { style: "thin", color: { rgb: colors.borderColor } },
        right: { style: "thin", color: { rgb: colors.borderColor } },
      },
    };
    styleMap[`${colLetter}${rowNumRate}`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 9.5,
        color: { rgb: colors.titleText },
      },
      fill: { fgColor: { rgb: colors.titleBg }, patternType: "solid" },
      alignment: {
        horizontal: c === 0 ? "left" : "center",
        vertical: "center",
      },
      border: {
        top: { style: "thin", color: { rgb: colors.borderColor } },
        bottom: { style: "medium", color: { rgb: colors.bannerBorderBottom } },
        left: { style: "thin", color: { rgb: colors.borderColor } },
        right: { style: "thin", color: { rgb: colors.borderColor } },
      },
    };
  }

  const wsMuster = XLSX.utils.aoa_to_sheet(worksheetData);
  wsMuster["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: lastColIdx } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: lastColIdx } },
    { s: { r: metaRow - 1, c: 1 }, e: { r: metaRow - 1, c: 2 } },
    { s: { r: metaRow - 1, c: 4 }, e: { r: metaRow - 1, c: 5 } },
    ...(totalCols >= 8
      ? [{ s: { r: metaRow - 1, c: 7 }, e: { r: metaRow - 1, c: lastColIdx } }]
      : []),
    {
      s: { r: kpiBannerRow - 1, c: 0 },
      e: { r: kpiBannerRow - 1, c: lastColIdx },
    },
    {
      s: { r: tableBannerRow - 1, c: 0 },
      e: { r: tableBannerRow - 1, c: lastColIdx },
    },
    { s: { r: rowNumPres - 1, c: 0 }, e: { r: rowNumPres - 1, c: 3 } },
    { s: { r: rowNumAbs - 1, c: 0 }, e: { r: rowNumAbs - 1, c: 3 } },
    { s: { r: rowNumRate - 1, c: 0 }, e: { r: rowNumRate - 1, c: 3 } },
  ];

  wsMuster["!cols"] = [
    { wch: 8 },
    { wch: 24 },
    { wch: 16 },
    { wch: 38 },
    { wch: 14 },
    { wch: 16 },
    ...dateColumns.map(() => ({ wch: 10 })),
  ];

  Object.keys(styleMap).forEach((cellRef) => {
    if (!wsMuster[cellRef]) wsMuster[cellRef] = { t: "s", v: "" };
    wsMuster[cellRef].s = styleMap[cellRef];
  });

  XLSX.utils.book_append_sheet(wb, wsMuster, "Attendance Matrix");

  const summarySheetData = [];
  const summaryStyleMap = {};

  summarySheetData.push([
    "CLEANER WORKFORCE ATTENDANCE ROSTER SUMMARY",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  for (let c = 0; c <= 7; c++) {
    const col = getColLetter(c);
    summaryStyleMap[`${col}1`] = {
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

  summarySheetData.push([
    `Audit Period: ${dateRangeDisplay} | Total Active Cleaners: ${totalEmployees}`,
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  for (let c = 0; c <= 7; c++) {
    const col = getColLetter(c);
    summaryStyleMap[`${col}2`] = {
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

  summarySheetData.push([]);

  const rosterHeaders = [
    "Sr. No.",
    "Cleaner Name",
    "Phone",
    "Assigned Washrooms",
    "Total Shifts",
    "Days Present",
    "Attendance Rate",
    "Compliance Tier",
  ];
  summarySheetData.push(rosterHeaders);
  const rosterHdrRow = summarySheetData.length;

  rosterHeaders.forEach((_, cIdx) => {
    const colLetter = getColLetter(cIdx);
    const align = cIdx === 1 || cIdx === 3 ? "left" : "center";
    summaryStyleMap[`${colLetter}${rosterHdrRow}`] = {
      font: {
        name: "Calibri",
        bold: true,
        sz: 10,
        color: { rgb: colors.tableHeaderText },
      },
      fill: { fgColor: { rgb: colors.tableHeaderBg }, patternType: "solid" },
      alignment: { horizontal: align, vertical: "center" },
      border: {
        top: { style: "medium", color: { rgb: colors.tableHeaderBg } },
        bottom: { style: "medium", color: { rgb: colors.tableHeaderBg } },
        left: { style: "thin", color: { rgb: colors.borderColor } },
        right: { style: "thin", color: { rgb: colors.borderColor } },
      },
    };
  });

  matrixRows.forEach((r, idx) => {
    const cleanerName = r.cleaner_name || r.employee_name || "-";
    const phone = r.cleaner_phone || "-";
    const assignedWashrooms =
      r.assigned_locations || r.site_beat || "Unassigned";
    const daysPresent = r.days_present ?? r.days_worked ?? 0;
    const rateVal =
      totalAuditDays > 0 ? (daysPresent / totalAuditDays) * 100 : 0;
    let tier = "LOW ATTENDANCE";
    let tierBg = colors.tierLowBg;
    let tierText = colors.tierLowText;
    if (rateVal >= 80) {
      tier = "HIGH ATTENDANCE";
      tierBg = colors.tierHighBg;
      tierText = colors.tierHighText;
    } else if (rateVal >= 50) {
      tier = "MODERATE ATTENDANCE";
      tierBg = colors.tierModBg;
      tierText = colors.tierModText;
    }

    const rowData = [
      idx + 1,
      cleanerName,
      phone,
      assignedWashrooms,
      totalAuditDays,
      daysPresent,
      `${rateVal.toFixed(0)}%`,
      tier,
    ];

    const rowNum = summarySheetData.length + 1;
    summarySheetData.push(rowData);

    const baseRowBg = idx % 2 === 0 ? "FFFFFF" : colors.rowOddBg;

    for (let c = 0; c <= 7; c++) {
      const colLetter = getColLetter(c);
      if (c === 7) {
        summaryStyleMap[`${colLetter}${rowNum}`] = {
          font: {
            name: "Calibri",
            bold: true,
            sz: 9,
            color: { rgb: tierText },
          },
          fill: { fgColor: { rgb: tierBg }, patternType: "solid" },
          alignment: { horizontal: "center", vertical: "center" },
          border: {
            left: { style: "thin", color: { rgb: colors.borderColor } },
            right: { style: "thin", color: { rgb: colors.borderColor } },
            top: { style: "thin", color: { rgb: colors.borderColor } },
            bottom: { style: "thin", color: { rgb: colors.borderColor } },
          },
        };
      } else {
        const align = c === 1 || c === 3 ? "left" : "center";
        summaryStyleMap[`${colLetter}${rowNum}`] = {
          font: { name: "Calibri", sz: 9.5, bold: c === 1 || c === 5 },
          fill: { fgColor: { rgb: baseRowBg }, patternType: "solid" },
          alignment: { horizontal: align, vertical: "center" },
          border: {
            left: { style: "thin", color: { rgb: colors.borderColor } },
            right: { style: "thin", color: { rgb: colors.borderColor } },
            top: { style: "thin", color: { rgb: colors.borderColor } },
            bottom: { style: "thin", color: { rgb: colors.borderColor } },
          },
        };
      }
    }
  });

  const wsSummary = XLSX.utils.aoa_to_sheet(summarySheetData);
  wsSummary["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 7 } },
  ];
  wsSummary["!cols"] = [
    { wch: 8 },
    { wch: 24 },
    { wch: 16 },
    { wch: 38 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 24 },
  ];

  Object.keys(summaryStyleMap).forEach((cellRef) => {
    if (!wsSummary[cellRef]) wsSummary[cellRef] = { t: "s", v: "" };
    wsSummary[cellRef].s = summaryStyleMap[cellRef];
  });

  XLSX.utils.book_append_sheet(wb, wsSummary, "Cleaner Summary");
  return workbookToBuffer(wb);
};
