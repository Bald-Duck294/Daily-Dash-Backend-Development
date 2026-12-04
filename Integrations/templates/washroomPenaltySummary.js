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

export const exportWashroomPenaltySummaryToPDF = (data = [], metadata = {}) => {
  const doc = new jsPDF("l", "mm", "a4");
  const isSingle =
    metadata?.is_single_washroom === true ||
    (data &&
      data.length === 1 &&
      (metadata?.location_id || metadata?.is_single_washroom !== false));

  if (isSingle && data && data.length > 0) {
    const loc = data[0];
    const violations = loc.violations_list || [];

    addLogosToHeader(doc);

    drawIndustrialHeaderTitle(
      doc,
      "SINGLE WASHROOM PENALTY REPORT",
      "Itemized Contractual SLA Violations & Facility Penalty Audit",
      "FACILITY SLA AUDIT",
    );

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.4);
    doc.roundedRect(14, 25, 269, 18, 1.5, 1.5, "FD");

    doc.setFontSize(7.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("FACILITY / WASHROOM:", 18, 30.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(15, 23, 42);
    doc.text(loc.location_name || metadata?.location_name || "N/A", 60, 30.5);

    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("ORGANIZATION:", 18, 35.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(15, 23, 42);
    doc.text(metadata?.organization || "N/A", 60, 35.5);

    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("MAPPED CLEANERS:", 18, 40.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(15, 23, 42);
    const cleanerStr =
      (loc.cleaners || metadata?.cleaners || []).join(", ") || "-";
    doc.text(
      cleanerStr.length > 70 ? cleanerStr.substring(0, 67) + "..." : cleanerStr,
      60,
      40.5,
    );

    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("AUDIT PERIOD:", 155, 30.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(15, 23, 42);
    doc.text(
      `${formatReportDateOnly(metadata?.date_range?.start)} to ${formatReportDateOnly(metadata?.date_range?.end)}`,
      185,
      30.5,
    );

    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("GENERATED ON:", 155, 35.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(15, 23, 42);
    doc.text(formatViolDate(metadata?.generated_on || Date.now()), 185, 35.5);

    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("REPORT SCOPE:", 155, 40.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(15, 23, 42);
    doc.text("Single Facility SLA Compliance & Penalty Ledger", 185, 40.5);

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
      `Rs. ${Number(loc.gross_amount || 0).toFixed(2)}`,
      `${loc.total_penalties || violations.length} total infraction(s)`,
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
      `Rs. ${Number(loc.waived_amount || 0).toFixed(2)}`,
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
      `Rs. ${Number(loc.pending_amount || 0).toFixed(2)}`,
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
      `Rs. ${Number(loc.approved_amount || 0).toFixed(2)}`,
      "Confirmed deductions",
      [236, 253, 245],
      [110, 231, 183],
      [4, 120, 87],
      [4, 120, 87],
    );

    doc.setFontSize(9.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(30, 41, 59);
    doc.text(
      `Itemized Washroom Penalties (${violations.length} records)`,
      14,
      67,
    );

    const tableHeaders = [
      [
        "Sr",
        "Penalty #",
        "Date",
        "Cleaner Responsible",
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
      v.cleaner_name || "-",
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
        fillColor: [109, 40, 217],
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
      loc.gross_amount,
      loc.waived_amount,
      loc.pending_amount,
      loc.approved_amount,
      "Washroom Penalty Reconciliation & Deductible",
      "Confirmed Washroom Deductions",
    );

    addLogosToAllPages(doc);
    return pdfToBuffer(doc);
  }

  addLogosToHeader(doc);

  drawIndustrialHeaderTitle(
    doc,
    "WASHROOM PENALTY SUMMARY REPORT",
    "Consolidated Facility SLA Violation & Penalty Audit Ledger",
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
  doc.text("TOTAL WASHROOMS:", 18, 36);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text(String(metadata?.total_washrooms ?? data?.length ?? 0), 52, 36);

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
    "Washrooms Penalized",
    String(metadata?.total_washrooms ?? data?.length ?? 0),
    "Total facilities",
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
      "Washroom Location",
      "Mapped Cleaners",
      "Penalties",
      "Gross (Rs.)",
      "Waived (Rs.)",
      "Approved (Rs.)",
      "Pending (Rs.)",
      "Disputes",
    ],
  ];

  const body = (data || []).map((w, idx) => [
    idx + 1,
    w.location_name || "-",
    (w.cleaners || []).slice(0, 2).join(", ") +
      ((w.cleaners || []).length > 2
        ? ` (+${(w.cleaners || []).length - 2})`
        : ""),
    w.total_penalties || 0,
    `Rs. ${Number(w.gross_amount || 0).toFixed(2)}`,
    `Rs. ${Number(w.waived_amount || 0).toFixed(2)}`,
    `Rs. ${Number(w.approved_amount || 0).toFixed(2)}`,
    `Rs. ${Number(w.pending_amount || 0).toFixed(2)}`,
    w.disputes_count || 0,
  ]);

  autoTable(doc, {
    head: headers,
    body,
    startY: 60,
    theme: "striped",
    headStyles: {
      fillColor: [109, 40, 217],
      textColor: 255,
      fontStyle: "bold",
      fontSize: 7.5,
    },
    bodyStyles: { fontSize: 7, cellPadding: 2.5 },
    margin: { left: 14, right: 14 },
  });

  const allViolations = [];
  (data || []).forEach((w) => {
    (w.violations_list || []).forEach((v) => {
      allViolations.push({
        ...v,
        location_name: w.location_name,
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
      `All Itemized Washroom Violations (${allViolations.length} records)`,
      14,
      nextY,
    );

    const violHeaders = [
      [
        "Sr",
        "Penalty #",
        "Date",
        "Washroom Location",
        "Cleaner Responsible",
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
      v.location_name || "-",
      v.cleaner_name || "-",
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
    "Overall Washrooms Penalty Reconciliation",
    "Confirmed Washroom Deductions",
  );

  addLogosToAllPages(doc);
  return pdfToBuffer(doc);
};

export const exportWashroomPenaltySummaryToExcel = (
  data = [],
  metadata = {},
) => {
  const wb = XLSX.utils.book_new();

  const summaryHeaders = [
    "Sr. No.",
    "Washroom Location",
    "Mapped Cleaners",
    "Total Penalties",
    "Gross Imposed (Rs.)",
    "Waived / Reversed (Rs.)",
    "Approved Deductible (Rs.)",
    "Pending Review (Rs.)",
    "Disputed Count",
  ];

  const summaryRows = [
    ["WASHROOM PENALTY SUMMARY REPORT"],
    [`Organization: ${metadata?.organization || "N/A"}`],
    [
      `Date Range: ${metadata?.date_range?.start || "Beginning"} to ${metadata?.date_range?.end || "Now"}`,
    ],
    [`Generated: ${new Date().toLocaleString("en-IN")}`],
    [],
    summaryHeaders,
  ];

  (data || []).forEach((w, idx) => {
    summaryRows.push([
      idx + 1,
      w.location_name || "-",
      (w.cleaners || []).join(", "),
      w.total_penalties || 0,
      Number(w.gross_amount || 0).toFixed(2),
      Number(w.waived_amount || 0).toFixed(2),
      Number(w.approved_amount || 0).toFixed(2),
      Number(w.pending_amount || 0).toFixed(2),
      w.disputes_count || 0,
    ]);
  });

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, "Washroom Summary");

  const itemizedRows = [
    ["ITEMIZED WASHROOM SLA PENALTY VIOLATIONS"],
    [`Organization: ${metadata?.organization || "N/A"}`],
    [],
    [
      "Sr. No.",
      "Penalty Number",
      "Date",
      "Washroom Location",
      "Cleaner Responsible",
      "Rule Code",
      "Rule Description",
      "Score",
      "Status",
      "Gross Imposed (Rs.)",
      "Approved Amount (Rs.)",
      "Review ID",
    ],
  ];

  let vIdx = 0;
  (data || []).forEach((w) => {
    (w.violations_list || []).forEach((v) => {
      vIdx++;
      itemizedRows.push([
        vIdx,
        v.penalty_number || `PEN-${v.penalty_id}`,
        v.date ? new Date(v.date).toLocaleDateString("en-IN") : "-",
        w.location_name || "-",
        v.cleaner_name || "-",
        v.rule_code || "RULE",
        v.rule_name || "SLA Deficiency",
        v.score !== null && v.score !== undefined
          ? Number(v.score).toFixed(1)
          : "-",
        v.status || "PENDING",
        Number(v.calculated_amount || 0).toFixed(2),
        Number(v.approved_amount || 0).toFixed(2),
        v.review_id ? `#${v.review_id}` : "-",
      ]);
    });
  });

  const wsDetails = XLSX.utils.aoa_to_sheet(itemizedRows);
  XLSX.utils.book_append_sheet(wb, wsDetails, "Itemized Violations");

  return workbookToBuffer(wb);
};
