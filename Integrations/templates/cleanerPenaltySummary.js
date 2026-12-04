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
  drawPdfBottomSummary,
  pdfToBuffer,
  workbookToBuffer,
} from "./shared.js";

export const exportCleanerPenaltySummaryToPDF = (data = [], metadata = {}) => {
  const doc = new jsPDF("l", "mm", "a4");
  const isSingle =
    metadata?.is_single_cleaner === true ||
    (data &&
      data.length === 1 &&
      (metadata?.cleaner_id || metadata?.is_single_cleaner !== false));

  if (isSingle && data && data.length > 0) {
    const cleaner = data[0];
    const violations = cleaner.violations_list || [];

    addLogosToHeader(doc);

    drawIndustrialHeaderTitle(
      doc,
      "SINGLE CLEANER PENALTY REPORT",
      "Itemized Contractual SLA Violations & Payroll Deduction Reconciliation",
      "CLEANER SLA AUDIT",
    );

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.4);
    doc.roundedRect(14, 25, 269, 18, 1.5, 1.5, "FD");

    doc.setFontSize(7.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("CLEANER NAME:", 18, 30.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(15, 23, 42);
    doc.text(cleaner.cleaner_name || metadata?.cleaner_name || "N/A", 52, 30.5);

    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("CONTACT DETAILS:", 18, 35.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(15, 23, 42);
    const phoneVal = cleaner.cleaner_phone || metadata?.cleaner_phone || "-";
    const emailVal = cleaner.cleaner_email || metadata?.cleaner_email || "-";
    doc.text(`Phone: ${phoneVal}   |   Email: ${emailVal}`, 52, 35.5);

    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("ORGANIZATION:", 18, 40.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(15, 23, 42);
    doc.text(metadata?.organization || "N/A", 52, 40.5);

    const washroomStr =
      (cleaner.locations || metadata?.locations || []).join(", ") || "-";
    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("ASSIGNED TO:", 155, 30.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(15, 23, 42);
    doc.text(
      washroomStr.length > 70
        ? washroomStr.substring(0, 67) + "..."
        : washroomStr,
      185,
      30.5,
    );

    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("AUDIT PERIOD:", 155, 35.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(15, 23, 42);
    doc.text(
      `${formatReportDateOnly(metadata?.date_range?.start)} to ${formatReportDateOnly(metadata?.date_range?.end)}`,
      185,
      35.5,
    );

    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("GENERATED ON:", 155, 40.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(15, 23, 42);
    doc.text(formatViolDate(metadata?.generated_on || Date.now()), 185, 40.5);

    const cardY = 46;
    const cardW = 64.5;
    const cardH = 16;
    const gap = 3.5;

    drawPdfKpiCard(
      doc,
      14,
      cardY,
      cardW,
      cardH,
      "Gross Penalties Imposed",
      `Rs. ${Number(cleaner.gross_amount || 0).toFixed(2)}`,
      `${cleaner.total_penalties || violations.length} total infraction(s)`,
      [248, 250, 252],
      [226, 232, 240],
      [71, 85, 105],
      [15, 23, 42],
    );
    drawPdfKpiCard(
      doc,
      14 + cardW + gap,
      cardY,
      cardW,
      cardH,
      "Waived / Overturned",
      `Rs. ${Number(cleaner.waived_amount || 0).toFixed(2)}`,
      "Disputed & forgiven",
      [248, 250, 252],
      [226, 232, 240],
      [71, 85, 105],
      [71, 85, 105],
    );
    drawPdfKpiCard(
      doc,
      14 + (cardW + gap) * 2,
      cardY,
      cardW,
      cardH,
      "Pending Review",
      `Rs. ${Number(cleaner.pending_amount || 0).toFixed(2)}`,
      "Awaiting supervisor",
      [254, 243, 199],
      [252, 211, 77],
      [180, 83, 9],
      [180, 83, 9],
    );
    drawPdfKpiCard(
      doc,
      14 + (cardW + gap) * 3,
      cardY,
      cardW,
      cardH,
      "Approved Deductible",
      `Rs. ${Number(cleaner.approved_amount || 0).toFixed(2)}`,
      "Confirmed for payroll",
      [236, 253, 245],
      [110, 231, 183],
      [4, 120, 87],
      [4, 120, 87],
    );

    doc.setFontSize(9.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(30, 41, 59);
    doc.text(
      `Itemized Violation Records (${violations.length} records)`,
      14,
      67,
    );

    const tableHeaders = [
      [
        "Sr",
        "Penalty #",
        "Date",
        "Facility / Washroom",
        "Breached Rule & Score",
        "Amount (Rs.)",
        "Status",
        "Dispute Reason",
        "Review",
      ],
    ];

    const tableBody = violations.map((v, idx) => [
      idx + 1,
      v.penalty_number || `PEN-${v.penalty_id}`,
      formatViolDate(v.date),
      v.location_name || "-",
      `${v.rule_code || "RULE"}${v.score !== null ? ` (Score: ${Number(v.score).toFixed(1)}/10)` : ""}`,
      `Rs. ${Number(v.calculated_amount || 0).toFixed(2)}`,
      v.status || "PENDING",
      v.dispute_reason ? `"${v.dispute_reason}"` : "-",
      v.review_id ? `Review #${v.review_id}` : "Daily Quota",
    ]);

    autoTable(doc, {
      head: tableHeaders,
      body: tableBody,
      startY: 70,
      theme: "grid",
      headStyles: {
        fillColor: [30, 58, 138],
        textColor: 255,
        fontStyle: "bold",
        fontSize: 7.5,
        halign: "left",
      },
      bodyStyles: {
        fontSize: 7,
        cellPadding: 2,
        textColor: [30, 41, 59],
      },
      columnStyles: {
        0: { cellWidth: 10, halign: "center" },
        1: { cellWidth: 32, fontStyle: "bold" },
        2: { cellWidth: 32 },
        3: { cellWidth: 50 },
        4: { cellWidth: 46 },
        5: { cellWidth: 24, halign: "right", fontStyle: "bold" },
        6: { cellWidth: 22, halign: "center" },
        7: { cellWidth: 33 },
        8: { cellWidth: 20, halign: "center" },
      },
      margin: { left: 14, right: 14 },
      didParseCell: (cellData) => {
        if (cellData.section === "body" && cellData.column.index === 6) {
          const val = String(cellData.cell.raw || "");
          if (val === "APPROVED") {
            cellData.cell.styles.textColor = [5, 150, 105];
            cellData.cell.styles.fontStyle = "bold";
          } else if (val === "PENDING") {
            cellData.cell.styles.textColor = [217, 119, 6];
            cellData.cell.styles.fontStyle = "bold";
          } else if (val === "REVERSED" || val === "REJECTED") {
            cellData.cell.styles.textColor = [100, 116, 139];
          }
        }
      },
    });

    const finalY = doc.lastAutoTable ? doc.lastAutoTable.finalY : 150;
    drawPdfBottomSummary(
      doc,
      finalY,
      cleaner.gross_amount,
      cleaner.waived_amount,
      cleaner.pending_amount,
      cleaner.approved_amount,
      "Penalty Reconciliation & Payroll Summary",
      "Approved Deductible for Payroll",
    );

    addLogosToAllPages(doc);
    return pdfToBuffer(doc);
  }

  addLogosToHeader(doc);

  drawIndustrialHeaderTitle(
    doc,
    "CLEANER PENALTY SUMMARY REPORT",
    "Consolidated Contractor & Cleaner SLA Penalty Audit Ledger",
    "INDUSTRIAL COMPLIANCE AUDIT",
  );

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.roundedRect(14, 25, 269, 14, 1.5, 1.5, "FD");

  doc.setFontSize(7.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(71, 85, 105);
  doc.text("ORGANIZATION:", 18, 31);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text(metadata?.organization || "N/A", 52, 31);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(71, 85, 105);
  doc.text("TOTAL CLEANERS:", 18, 36);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text(String(metadata?.total_cleaners ?? data?.length ?? 0), 52, 36);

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

  const cardW = 51;
  const cardH = 15;
  const gap = 3.5;
  const cardY = 42;

  drawPdfKpiCard(
    doc,
    14,
    cardY,
    cardW,
    cardH,
    "Cleaners Penalized",
    String(metadata?.total_cleaners ?? data?.length ?? 0),
    "Total subjects",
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
    "Gross Penalties",
    `Rs. ${Number(metadata?.gross_amount || 0).toFixed(2)}`,
    "Calculated sum",
    [254, 243, 199],
    [252, 211, 77],
    [180, 83, 9],
    [180, 83, 9],
  );
  drawPdfKpiCard(
    doc,
    14 + (cardW + gap) * 2,
    cardY,
    cardW,
    cardH,
    "Waived / Forgiven",
    `Rs. ${Number(metadata?.waived_amount || 0).toFixed(2)}`,
    "Disputes accepted",
    [248, 250, 252],
    [226, 232, 240],
    [71, 85, 105],
    [71, 85, 105],
  );
  drawPdfKpiCard(
    doc,
    14 + (cardW + gap) * 3,
    cardY,
    cardW,
    cardH,
    "Confirmed Deductions",
    `Rs. ${Number(metadata?.approved_amount || 0).toFixed(2)}`,
    "Ready for payroll",
    [236, 253, 245],
    [110, 231, 183],
    [4, 120, 87],
    [4, 120, 87],
  );
  drawPdfKpiCard(
    doc,
    14 + (cardW + gap) * 4,
    cardY,
    cardW,
    cardH,
    "Pending Balance",
    `Rs. ${Number(metadata?.pending_amount || 0).toFixed(2)}`,
    "Awaiting supervisor",
    [239, 246, 255],
    [191, 219, 254],
    [29, 78, 216],
    [29, 78, 216],
  );

  const headers = [
    [
      "Sr",
      "Cleaner Name",
      "Phone",
      "Assigned Washrooms",
      "Penalties",
      "Gross (Rs.)",
      "Waived (Rs.)",
      "Approved (Rs.)",
      "Pending (Rs.)",
      "Disputes",
    ],
  ];

  const body = (data || []).map((c, idx) => [
    idx + 1,
    c.cleaner_name || "-",
    c.cleaner_phone || "-",
    (c.locations || []).slice(0, 2).join(", ") +
      ((c.locations || []).length > 2
        ? ` (+${(c.locations || []).length - 2})`
        : ""),
    c.total_penalties || 0,
    `Rs. ${Number(c.gross_amount || 0).toFixed(2)}`,
    `Rs. ${Number(c.waived_amount || 0).toFixed(2)}`,
    `Rs. ${Number(c.approved_amount || 0).toFixed(2)}`,
    `Rs. ${Number(c.pending_amount || 0).toFixed(2)}`,
    c.disputes_count || 0,
  ]);

  autoTable(doc, {
    head: headers,
    body,
    startY: 60,
    theme: "striped",
    headStyles: {
      fillColor: [30, 58, 138],
      textColor: 255,
      fontStyle: "bold",
      fontSize: 7.5,
    },
    bodyStyles: { fontSize: 7, cellPadding: 2.5 },
    margin: { left: 14, right: 14 },
  });

  const allViolations = [];
  (data || []).forEach((c) => {
    (c.violations_list || []).forEach((v) => {
      allViolations.push({
        ...v,
        cleaner_name: c.cleaner_name,
        cleaner_phone: c.cleaner_phone,
      });
    });
  });

  if (allViolations.length > 0) {
    let nextY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : 120) + 8;
    if (nextY + 30 > doc.internal.pageSize.height - 15) {
      doc.addPage();
      nextY = 18;
    }

    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(30, 41, 59);
    doc.text(
      `All Itemized SLA Penalty Violations (${allViolations.length} records)`,
      14,
      nextY,
    );

    const violHeaders = [
      [
        "Sr",
        "Penalty #",
        "Date",
        "Cleaner Name",
        "Facility / Washroom",
        "Breached Rule & Score",
        "Amount (Rs.)",
        "Status",
        "Dispute Reason",
      ],
    ];

    const violBody = allViolations.map((v, idx) => [
      idx + 1,
      v.penalty_number || `PEN-${v.penalty_id}`,
      formatViolDate(v.date),
      v.cleaner_name || "-",
      v.location_name || "-",
      `${v.rule_code || "RULE"}${v.score !== null ? ` (${Number(v.score).toFixed(1)}/10)` : ""}`,
      `Rs. ${Number(v.calculated_amount || 0).toFixed(2)}`,
      v.status || "PENDING",
      v.dispute_reason ? `"${v.dispute_reason}"` : "-",
    ]);

    autoTable(doc, {
      head: violHeaders,
      body: violBody,
      startY: nextY + 3,
      theme: "grid",
      headStyles: {
        fillColor: [51, 65, 85],
        textColor: 255,
        fontSize: 7,
        fontStyle: "bold",
      },
      bodyStyles: { fontSize: 6.5, cellPadding: 1.8 },
      margin: { left: 14, right: 14 },
    });
  }

  const finalY = doc.lastAutoTable ? doc.lastAutoTable.finalY : 160;
  drawPdfBottomSummary(
    doc,
    finalY,
    metadata?.gross_amount,
    metadata?.waived_amount,
    metadata?.pending_amount,
    metadata?.approved_amount,
    "Overall Organization Penalty Reconciliation",
    "Total Approved Deductible",
  );

  addLogosToAllPages(doc);
  return pdfToBuffer(doc);
};

export const exportCleanerPenaltySummaryToExcel = (data = [], metadata = {}) => {
  const wb = XLSX.utils.book_new();

  const colors = {
    title: "1E3A8A",
    headerBg: "F1F5F9",
    headerText: "1E293B",
    summaryBg: "0F766E",
    summaryText: "FFFFFF",
    tableBg: "2563EB",
    tableText: "FFFFFF",
    altRowBg: "F8FAFC",
    borderColor: "CBD5E1",
    totalBg: "E2E8F0",
  };

  const createCellStyle = (
    bgColor = "FFFFFF",
    textColor = "000000",
    bold = false,
    align = "left",
    wrapText = false,
  ) => ({
    font: { bold, color: { rgb: textColor }, sz: 10 },
    fill: { fgColor: { rgb: bgColor }, patternType: "solid" },
    alignment: { horizontal: align, vertical: "center", wrapText },
    border: {
      left: { style: "thin", color: { rgb: colors.borderColor } },
      right: { style: "thin", color: { rgb: colors.borderColor } },
      top: { style: "thin", color: { rgb: colors.borderColor } },
      bottom: { style: "thin", color: { rgb: colors.borderColor } },
    },
  });

  const createHeaderStyle = (
    bgColor,
    textColor = "FFFFFF",
    bold = true,
    sz = 11,
  ) => ({
    font: { bold, color: { rgb: textColor }, sz },
    fill: { fgColor: { rgb: bgColor }, patternType: "solid" },
    alignment: { horizontal: "center", vertical: "center", wrapText: true },
    border: {
      left: { style: "thin", color: { rgb: colors.borderColor } },
      right: { style: "thin", color: { rgb: colors.borderColor } },
      top: { style: "thin", color: { rgb: colors.borderColor } },
      bottom: { style: "thin", color: { rgb: colors.borderColor } },
    },
  });

  let sumPenalties = 0;
  let sumGross = 0;
  let sumApproved = 0;
  let sumPending = 0;
  let sumWaived = 0;
  let sumDisputes = 0;

  (data || []).forEach((c) => {
    sumPenalties += Number(c.total_penalties || 0);
    sumGross += Number(c.gross_amount || 0);
    sumApproved += Number(c.approved_amount || 0);
    sumPending += Number(c.pending_amount || 0);
    sumWaived += Number(c.waived_amount || 0);
    sumDisputes += Number(c.disputes_count || 0);
  });

  const worksheetData = [];
  const styleMap = {};

  worksheetData.push(["CLEANER PENALTY SUMMARY REPORT"]);
  styleMap["A1"] = {
    font: { bold: true, sz: 16, color: { rgb: "FFFFFF" } },
    fill: { fgColor: { rgb: colors.title }, patternType: "solid" },
    alignment: { horizontal: "center", vertical: "center" },
  };

  worksheetData.push([]);

  const formattedGenDate = new Date(
    metadata?.generated_on || Date.now(),
  ).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  worksheetData.push([
    "",
    "Organization:",
    metadata?.organization || "N/A",
    "",
    "Generated On:",
    formattedGenDate,
  ]);
  const row3 = worksheetData.length;
  styleMap[`B${row3}`] = createCellStyle(
    "FFFFFF",
    colors.headerText,
    true,
    "left",
  );
  styleMap[`C${row3}`] = createCellStyle("FFFFFF", "000000", false, "left");
  styleMap[`E${row3}`] = createCellStyle(
    "FFFFFF",
    colors.headerText,
    true,
    "left",
  );
  styleMap[`F${row3}`] = createCellStyle("FFFFFF", "000000", false, "left");

  worksheetData.push([
    "",
    "Date Range:",
    `${metadata?.date_range?.start || "Beginning"} to ${metadata?.date_range?.end || "Now"}`,
    "",
    "Report Type:",
    "Contractual Penalty Deduction Summary",
  ]);
  const row4 = worksheetData.length;
  styleMap[`B${row4}`] = createCellStyle(
    "FFFFFF",
    colors.headerText,
    true,
    "left",
  );
  styleMap[`C${row4}`] = createCellStyle("FFFFFF", "000000", false, "left");
  styleMap[`E${row4}`] = createCellStyle(
    "FFFFFF",
    colors.headerText,
    true,
    "left",
  );
  styleMap[`F${row4}`] = createCellStyle("FFFFFF", "000000", false, "left");

  worksheetData.push([]);

  worksheetData.push(["", "EXECUTIVE SUMMARY METRICS"]);
  const kpiBannerRow = worksheetData.length;
  styleMap[`B${kpiBannerRow}`] = {
    font: { bold: true, sz: 11, color: { rgb: "FFFFFF" } },
    fill: { fgColor: { rgb: colors.summaryBg }, patternType: "solid" },
    alignment: { horizontal: "center", vertical: "center" },
  };

  const kpiHeaders = [
    "",
    "Total Cleaners",
    "Total Penalties",
    "Gross Imposed (Rs.)",
    "Approved / Deducted (Rs.)",
    "Pending Approval (Rs.)",
    "Waived / Reversed (Rs.)",
    "Disputes Count",
  ];
  worksheetData.push(kpiHeaders);
  const kpiHeaderRow = worksheetData.length;
  kpiHeaders.forEach((h, colIdx) => {
    if (!h) return;
    const colLetter = String.fromCharCode(65 + colIdx);
    styleMap[`${colLetter}${kpiHeaderRow}`] = createHeaderStyle(
      colors.headerBg,
      colors.headerText,
      true,
      10,
    );
  });

  const kpiValues = [
    "",
    metadata?.total_cleaners || (data || []).length,
    sumPenalties,
    sumGross.toFixed(2),
    sumApproved.toFixed(2),
    sumPending.toFixed(2),
    sumWaived.toFixed(2),
    metadata?.disputes_count || sumDisputes,
  ];
  worksheetData.push(kpiValues);
  const kpiValRow = worksheetData.length;
  kpiValues.forEach((_, colIdx) => {
    if (colIdx === 0) return;
    const colLetter = String.fromCharCode(65 + colIdx);
    const align = colIdx >= 3 && colIdx <= 6 ? "right" : "center";
    styleMap[`${colLetter}${kpiValRow}`] = createCellStyle(
      "FFFFFF",
      "000000",
      true,
      align,
    );
  });

  worksheetData.push([]);

  worksheetData.push(["CLEANER-WISE PENALTY BREAKDOWN"]);
  const tableBannerRow = worksheetData.length;
  styleMap[`A${tableBannerRow}`] = {
    font: { bold: true, sz: 12, color: { rgb: "FFFFFF" } },
    fill: { fgColor: { rgb: colors.title }, patternType: "solid" },
    alignment: { horizontal: "left", vertical: "center" },
  };

  const tableHeaders = [
    "Sr. No.",
    "Cleaner Name",
    "Phone Number",
    "Assigned Washrooms",
    "Total Penalties",
    "Gross Imposed (Rs.)",
    "Approved / Deducted (Rs.)",
    "Pending Approval (Rs.)",
    "Waived / Reversed (Rs.)",
    "Disputes Count",
  ];

  worksheetData.push(tableHeaders);
  const tableHeaderRowNum = worksheetData.length;
  tableHeaders.forEach((_, colIdx) => {
    const colLetter = String.fromCharCode(65 + colIdx);
    styleMap[`${colLetter}${tableHeaderRowNum}`] = createHeaderStyle(
      colors.tableBg,
      colors.tableText,
      true,
    );
  });

  (data || []).forEach((c, idx) => {
    const pCount = Number(c.total_penalties || 0);
    const gAmt = Number(c.gross_amount || 0);
    const aAmt = Number(c.approved_amount || 0);
    const pendAmt = Number(c.pending_amount || 0);
    const wAmt = Number(c.waived_amount || 0);
    const dCount = Number(c.disputes_count || 0);

    const rowData = [
      idx + 1,
      c.cleaner_name || "N/A",
      c.cleaner_phone || "-",
      (c.locations || []).join(", ") || "-",
      pCount,
      gAmt.toFixed(2),
      aAmt.toFixed(2),
      pendAmt.toFixed(2),
      wAmt.toFixed(2),
      dCount,
    ];

    const rNum = worksheetData.length + 1;
    worksheetData.push(rowData);

    const bgColor = idx % 2 === 0 ? "FFFFFF" : colors.altRowBg;
    rowData.forEach((_, colIdx) => {
      const colLetter = String.fromCharCode(65 + colIdx);
      const isBold = colIdx === 1 || colIdx === 4 || colIdx === 5;
      const align =
        colIdx === 0 || colIdx === 2 || colIdx === 4 || colIdx === 9
          ? "center"
          : colIdx >= 5 && colIdx <= 8
            ? "right"
            : "left";
      styleMap[`${colLetter}${rNum}`] = createCellStyle(
        bgColor,
        "000000",
        isBold,
        align,
        colIdx === 3,
      );
    });
  });

  if ((data || []).length > 0) {
    const totalRow = [
      "TOTAL",
      "",
      "",
      "",
      sumPenalties,
      sumGross.toFixed(2),
      sumApproved.toFixed(2),
      sumPending.toFixed(2),
      sumWaived.toFixed(2),
      sumDisputes,
    ];
    const totalRowNum = worksheetData.length + 1;
    worksheetData.push(totalRow);

    totalRow.forEach((_, colIdx) => {
      const colLetter = String.fromCharCode(65 + colIdx);
      const align =
        colIdx === 0 || colIdx === 4 || colIdx === 9
          ? "center"
          : colIdx >= 5 && colIdx <= 8
            ? "right"
            : "left";
      styleMap[`${colLetter}${totalRowNum}`] = createCellStyle(
        colors.totalBg,
        "000000",
        true,
        align,
      );
    });
  }

  const ws = XLSX.utils.aoa_to_sheet(worksheetData);

  Object.keys(styleMap).forEach((cellRef) => {
    if (!ws[cellRef]) ws[cellRef] = {};
    ws[cellRef].s = styleMap[cellRef];
  });

  const colWidths = [10, 24, 18, 34, 16, 22, 26, 24, 24, 16];
  worksheetData.forEach((row, rIdx) => {
    if (rIdx === 0 || rIdx === 5 || rIdx === 9) return;
    if (!Array.isArray(row)) return;
    row.forEach((val, cIdx) => {
      if (val === null || val === undefined) return;
      const strLen = String(val).length;
      colWidths[cIdx] = Math.max(colWidths[cIdx] || 12, strLen + 4);
    });
  });
  ws["!cols"] = colWidths.map((w) => ({ wch: Math.min(w, 55) }));

  ws["!rows"] = [
    { hpx: 32 },
    { hpx: 8 },
    { hpx: 20 },
    { hpx: 20 },
    { hpx: 8 },
    { hpx: 24 },
    { hpx: 22 },
    { hpx: 24 },
    { hpx: 8 },
    { hpx: 26 },
    { hpx: 26 },
  ];

  const merges = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 9 } },
    { s: { r: kpiBannerRow - 1, c: 1 }, e: { r: kpiBannerRow - 1, c: 7 } },
    { s: { r: tableBannerRow - 1, c: 0 }, e: { r: tableBannerRow - 1, c: 9 } },
  ];
  if ((data || []).length > 0) {
    const totalRowIdx = worksheetData.length - 1;
    merges.push({ s: { r: totalRowIdx, c: 0 }, e: { r: totalRowIdx, c: 3 } });
  }
  ws["!merges"] = merges;

  XLSX.utils.book_append_sheet(wb, ws, "Penalty Summary");

  const itemizedRows = [];
  const itemizedStyles = {};

  itemizedRows.push(["ITEMIZED PENALTY VIOLATIONS BREAKDOWN"]);
  itemizedStyles["A1"] = {
    font: { bold: true, sz: 15, color: { rgb: "FFFFFF" } },
    fill: { fgColor: { rgb: colors.title }, patternType: "solid" },
    alignment: { horizontal: "center", vertical: "center" },
  };

  itemizedRows.push([]);

  const detailHeaders = [
    "Sr. No.",
    "Penalty Number",
    "Violation Date",
    "Cleaner Name",
    "Phone Number",
    "Washroom Location",
    "Rule Code",
    "Rule Description",
    "Hygiene Score",
    "Status",
    "Gross Imposed (Rs.)",
    "Approved Amount (Rs.)",
    "Review ID",
  ];
  const detailHeaderRowNum = itemizedRows.length + 1;
  itemizedRows.push(detailHeaders);
  detailHeaders.forEach((_, colIdx) => {
    const colLetter = String.fromCharCode(65 + colIdx);
    itemizedStyles[`${colLetter}${detailHeaderRowNum}`] = createHeaderStyle(
      "1E40AF",
      "FFFFFF",
      true,
    );
  });

  let violIdx = 0;
  (data || []).forEach((c) => {
    (c.violations_list || []).forEach((v) => {
      violIdx++;
      const formattedDate = v.date
        ? new Date(v.date).toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
          })
        : "-";

      const rData = [
        violIdx,
        v.penalty_number || `PEN-${v.penalty_id}`,
        formattedDate,
        c.cleaner_name || "N/A",
        c.cleaner_phone || "-",
        v.location_name || "-",
        v.rule_code || "RULE",
        v.rule_name || "SLA Deficiency",
        v.score !== null && v.score !== undefined
          ? Number(v.score).toFixed(1)
          : "-",
        v.status || "PENDING",
        Number(v.calculated_amount || 0).toFixed(2),
        Number(v.approved_amount || 0).toFixed(2),
        v.review_id ? `#${v.review_id}` : "-",
      ];

      const rNum = itemizedRows.length + 1;
      itemizedRows.push(rData);

      const bgColor = violIdx % 2 === 0 ? "FFFFFF" : colors.altRowBg;
      rData.forEach((_, colIdx) => {
        const colLetter = String.fromCharCode(65 + colIdx);
        const isBold = colIdx === 1 || colIdx === 9;
        const align =
          colIdx === 0 ||
          colIdx === 1 ||
          colIdx === 2 ||
          colIdx === 4 ||
          colIdx === 6 ||
          colIdx === 8 ||
          colIdx === 9 ||
          colIdx === 12
            ? "center"
            : colIdx === 10 || colIdx === 11
              ? "right"
              : "left";
        itemizedStyles[`${colLetter}${rNum}`] = createCellStyle(
          bgColor,
          "000000",
          isBold,
          align,
        );
      });
    });
  });

  const wsDetails = XLSX.utils.aoa_to_sheet(itemizedRows);
  Object.keys(itemizedStyles).forEach((cellRef) => {
    if (!wsDetails[cellRef]) wsDetails[cellRef] = {};
    wsDetails[cellRef].s = itemizedStyles[cellRef];
  });

  const detailColWidths = [8, 18, 16, 24, 16, 30, 16, 32, 14, 16, 20, 22, 14];
  itemizedRows.forEach((row, rIdx) => {
    if (rIdx === 0) return;
    if (!Array.isArray(row)) return;
    row.forEach((val, cIdx) => {
      if (val === null || val === undefined) return;
      const strLen = String(val).length;
      detailColWidths[cIdx] = Math.max(detailColWidths[cIdx] || 12, strLen + 4);
    });
  });
  wsDetails["!cols"] = detailColWidths.map((w) => ({ wch: Math.min(w, 60) }));

  wsDetails["!rows"] = [{ hpx: 30 }, { hpx: 8 }, { hpx: 26 }];
  wsDetails["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 12 } }];

  XLSX.utils.book_append_sheet(wb, wsDetails, "Itemized Violations");
  return workbookToBuffer(wb);
};
