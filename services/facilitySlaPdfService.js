import fs from "fs";
import path from "path";
import axios from "axios";
import sharp from "sharp";
import {
  jsPDF,
  autoTable,
  pdfToBuffer,
} from "../Integrations/templates/shared.js";
import {
  DEFAULT_SCORE_BANDS,
  DEFAULT_FREQUENCY_BANDS,
} from "./facilitySlaBudgetService.js";

const sanitizePdfText = (val) =>
  String(val ?? "")
    .replace(/₹/g, "Rs. ")
    .replace(/—/g, "-")
    .replace(/–/g, "-")
    .replace(/÷/g, "/")
    .replace(/×/g, "x");

const formatRs = (val, decimals = 0) =>
  `Rs. ${Number(val || 0).toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;

const ALLOCATION_MODE_META = {
  PER_WASHROOM: {
    label: "Per Washroom (Equal Split)",
    desc: "Total monthly budget is split equally across all washrooms.",
  },
  PER_SEAT_FIXTURE: {
    label: "Per WC / Seat",
    desc: "Total monthly budget is weighted by each washroom's WC / Seat count.",
  },
  PER_SQFT: {
    label: "Per Sq. Ft / Sq. Metre",
    desc: "Total monthly budget is weighted by each washroom's floor area (sq. ft).",
  },
  PER_BLOCK: {
    label: "Per Block / Zone",
    desc: "Total monthly budget is allocated across washrooms by Block / Zone.",
  },
  LUMP_SUM: {
    label: "Facility Lump Sum",
    desc: "Facility lump-sum monthly budget is distributed across all washrooms.",
  },
};

const getAllocationModeInfo = (contract, isShadowMode, washroomCount) => {
  const mode = contract?.allocation_mode || "PER_WASHROOM";
  const meta = ALLOCATION_MODE_META[mode] || ALLOCATION_MODE_META.PER_WASHROOM;
  const totalBudget = Number(contract?.total_monthly_budget || 0);

  if (isShadowMode) {
    return {
      granularityLabel: meta.label,
      billingModeLabel: "Test Mode (Rs. 100 / Washroom)",
      label: `${meta.label} — Test Mode (Rs. 100 / Washroom)`,
      desc: `Contract Basis: ${meta.label}. In Test Mode, every washroom's monthly bill is normalized to Rs. 100. For real amounts, multiply by (monthly rate / 100). Percentages stay identical.`,
    };
  }

  const isYearly = contract?.frequency_bands?.budget_cycle === "YEARLY";
  const hasManual =
    Array.isArray(contract?.washroom_allocations) &&
    contract.washroom_allocations.some((a) => Number(a.manual_budget || 0) > 0);
  const manualNote = hasManual
    ? " Custom per-washroom amounts are applied where entered."
    : "";
  const budgetSummary =
    totalBudget > 0
      ? isYearly
        ? `${formatRs(totalBudget * 12)}/yr (${formatRs(totalBudget)}/mo)`
        : `${formatRs(totalBudget)}/mo`
      : "";
  return {
    granularityLabel: meta.label,
    billingModeLabel: `Actual Contract Budget${budgetSummary ? ` (${budgetSummary})` : ""}`,
    label: `${meta.label}${budgetSummary ? ` (${budgetSummary})` : ""}`,
    desc: `Bill generated via ${meta.label} across ${washroomCount} washroom(s)${
      budgetSummary ? ` (Budget: ${budgetSummary})` : ""
    }.${manualNote}`,
  };
};

const remoteLogoCache = new Map();

const loadRemoteLogo = async (url) => {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (remoteLogoCache.has(trimmed)) return remoteLogoCache.get(trimmed);
  try {
    let rawBuf = null;
    if (/^https?:\/\//i.test(trimmed)) {
      const res = await axios.get(trimmed, {
        responseType: "arraybuffer",
        timeout: 5000,
      });
      rawBuf = Buffer.from(res.data);
    } else if (trimmed.startsWith("data:image/")) {
      const b64 = trimmed.split(",")[1];
      if (b64) rawBuf = Buffer.from(b64, "base64");
    } else {
      const localPath = path.isAbsolute(trimmed)
        ? trimmed
        : path.resolve(process.cwd(), trimmed.replace(/^\/+/, ""));
      if (fs.existsSync(localPath)) {
        rawBuf = fs.readFileSync(localPath);
      }
    }
    if (!rawBuf) {
      remoteLogoCache.set(trimmed, null);
      return null;
    }

    // Flatten transparency onto white and convert any format (WebP/PNG/JPEG) to crisp PNG
    const img = sharp(rawBuf);
    const meta = await img.metadata();
    const pngBuf = await img
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .png()
      .toBuffer();
    const aspectRatio =
      meta.width && meta.height ? meta.width / meta.height : 1;
    const entry = {
      dataUri: `data:image/png;base64,${pngBuf.toString("base64")}`,
      imgType: "PNG",
      aspectRatio,
    };
    remoteLogoCache.set(trimmed, entry);
    return entry;
  } catch (err) {
    console.warn("[SLA PDF] Could not load company logo:", err?.message || err);
    remoteLogoCache.set(trimmed, null);
    return null;
  }
};

const getScoreTier = (score) => {
  if (score === null || score === undefined) {
    return { label: "No inspection", bg: [241, 245, 249], text: [100, 116, 139], border: [203, 213, 225] };
  }
  const s = Number(score);
  if (s >= 9.0) return { label: "Excellent", bg: [209, 250, 229], text: [6, 95, 70], border: [110, 231, 183] };
  if (s >= 7.0) return { label: "Good", bg: [219, 234, 254], text: [29, 78, 216], border: [147, 197, 253] };
  if (s >= 6.0) return { label: "Average", bg: [254, 243, 199], text: [180, 83, 9], border: [252, 211, 77] };
  return { label: "Poor", bg: [255, 228, 230], text: [190, 18, 60], border: [253, 164, 175] };
};

const drawPageHeader = (doc, { orgLabel, periodLabel, rightSub, companyLogo }) => {
  // SaafAI typographic wordmark
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.setTextColor(15, 23, 42);
  doc.text("Saaf", 14, 15);
  const w = doc.getTextWidth("Saaf");
  doc.setTextColor(14, 165, 233);
  doc.text("AI", 14 + w, 15);
  const aiW = doc.getTextWidth("AI");

  // Company / Org logo alongside SaafAI
  if (companyLogo?.dataUri) {
    try {
      const divX = 14 + w + aiW + 4;
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.35);
      doc.line(divX, 6.5, divX, 18);
      const logoH = 13;
      const logoW = Math.min(34, Math.max(12, logoH * (companyLogo.aspectRatio || 1)));
      doc.addImage(
        companyLogo.dataUri,
        companyLogo.imgType,
        divX + 3.5,
        5.5,
        logoW,
        logoH,
        undefined,
        "FAST",
      );
    } catch {
      // Ignore invalid/corrupt remote logo image
    }
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizePdfText(orgLabel), 196, 12.2, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.4);
  doc.setTextColor(100, 116, 139);
  doc.text(sanitizePdfText(rightSub || periodLabel), 196, 16.5, {
    align: "right",
  });

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.35);
  doc.line(14, 20, 196, 20);
};

const drawPageFooter = (doc, pageNum, totalPages, generatedDate) => {
  const pageHeight = doc.internal.pageSize.height;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.line(14, pageHeight - 12, 196, pageHeight - 12);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.8);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Penalty Bill · SaafAI, a brand of Clean Tech AI Pvt Ltd · Generated ${generatedDate} · Page ${pageNum} of ${totalPages}`,
    14,
    pageHeight - 7.5,
  );
};

const drawRingGauge = (doc, cx, cy, r, pct, colorRgb, centerTop, centerBottom) => {
  // Track circle
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(2.4);
  doc.circle(cx, cy, r, "S");

  // Progress arc approximated with small line segments
  const clamped = Math.max(0, Math.min(100, Number(pct || 0)));
  if (clamped > 0) {
    doc.setDrawColor(...colorRgb);
    doc.setLineWidth(2.4);
    const steps = Math.max(8, Math.round((clamped / 100) * 48));
    const startAngle = -Math.PI / 2;
    const totalAngle = (clamped / 100) * Math.PI * 2;
    for (let i = 0; i < steps; i++) {
      const a1 = startAngle + (totalAngle * i) / steps;
      const a2 = startAngle + (totalAngle * (i + 1)) / steps;
      doc.line(
        cx + r * Math.cos(a1),
        cy + r * Math.sin(a1),
        cx + r * Math.cos(a2),
        cy + r * Math.sin(a2),
      );
    }
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text(String(centerTop), cx, cy + (centerBottom ? 0.2 : 1.2), {
    align: "center",
  });

  if (centerBottom) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(4.5);
    doc.setTextColor(...colorRgb);
    doc.text(String(centerBottom).toUpperCase(), cx, cy + 3.4, {
      align: "center",
    });
  }
};

/**
 * Generates a 3-page Portrait A4 SaafAI Facility Shadow Bill PDF matching the
 * Financial Dashboard, Waterfall, Washroom Bars, Stopped/Active Tables & Rules/Findings layout.
 */
export async function buildShadowBillPdfBuffer({
  companyName,
  companyLogoUrl,
  facilityCompanyName,
  billData,
}) {
  const doc = new jsPDF("p", "mm", "a4");
  const companyLogo = await loadRemoteLogo(companyLogoUrl);
  const {
    contract,
    period = {},
    isShadowMode,
    kpis = {},
    waterfall = {},
    lineItems = [],
  } = billData || {};

  const scoreBands = (
    Array.isArray(contract?.score_bands) && contract.score_bands.length > 0
      ? contract.score_bands
      : DEFAULT_SCORE_BANDS
  )
    .slice()
    .sort((a, b) => Number(b.minScore) - Number(a.minScore));

  const freqBands = {
    ...DEFAULT_FREQUENCY_BANDS,
    ...(contract?.frequency_bands || {}),
  };

  const allocationInfo = getAllocationModeInfo(contract, isShadowMode, lineItems.length);
  const generatedDate = new Date().toISOString().slice(0, 10);
  const orgTitle = `Penalty Bill · ${companyName || "SaafAI Client"}${
    facilityCompanyName ? ` · ${facilityCompanyName}` : ""
  }`;
  const periodStr = `Period ${period.startDate || "-"} to ${period.endDate || "-"} (${period.totalPeriodDays || 0} days)`;
  const headerSub = `${periodStr} · ${lineItems.length} washrooms · Issued ${generatedDate}`;

  // =========================================================================
  // PAGE 1: FINANCIAL DASHBOARD, WATERFALL & PAYABLE BY WASHROOM BARS
  // =========================================================================
  drawPageHeader(doc, {
    orgLabel: orgTitle,
    periodLabel: periodStr,
    rightSub: headerSub,
    companyLogo,
  });

  // Headline & Subheadline
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(79, 70, 229);
  doc.text("FINANCIAL DASHBOARD", 14, 26.5);

  const payablePct = Number(kpis.payablePct || 0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Only ${Math.round(payablePct)}% of the cleaning bill would be payable under score-linked payment.`,
    14,
    33,
    { maxWidth: 182 },
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  doc.text(
    sanitizePdfText(
      `Of ${formatRs(kpis.totalBilled)} billed, ${formatRs(kpis.netPayable)} would be paid and ${formatRs(kpis.totalDeducted)} deducted. ${kpis.stoppedCount || 0} washroom(s) where cleaning stopped account for ${formatRs(waterfall.stoppedDeduction)} of the deduction.`,
    ),
    14,
    40.5,
    { maxWidth: 182 },
  );

  // 4 KPI Cards (y = 46, total width = 182mm -> 4 cards x 43.25mm + 3 gaps x 3mm)
  const cardY = 46;
  const cardW = 43.25;
  const cardH = 22;
  const cardGap = 3;

  // Card 1: PAYABLE (with donut ring)
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(14, cardY, cardW, cardH, 2, 2, "FD");
  drawRingGauge(
    doc,
    14 + 8.5,
    cardY + 11,
    5.8,
    payablePct,
    [13, 148, 136],
    `${Math.round(payablePct)}%`,
    null,
  );
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text("PAYABLE", 14 + 17, cardY + 6.5);
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(formatRs(kpis.netPayable), 14 + 17, cardY + 12.2);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.3);
  doc.setTextColor(100, 116, 139);
  doc.text(`of ${formatRs(kpis.totalBilled)} billed`, 14 + 17, cardY + 16.8);

  // Card 2: DEDUCTED
  const c2x = 14 + (cardW + cardGap);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(c2x, cardY, cardW, cardH, 2, 2, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text("DEDUCTED", c2x + 3.5, cardY + 6.5);
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(formatRs(kpis.totalDeducted), c2x + 3.5, cardY + 12.8);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`${Math.round(kpis.deductedPct || 0)}% of the bill`, c2x + 3.5, cardY + 17.5);

  // Card 3: CLEANING STOPPED
  const c3x = 14 + (cardW + cardGap) * 2;
  const stoppedBilled = lineItems
    .filter((i) => i.freq_rule_type === "STOPPED")
    .reduce((s, i) => s + Number(i.allocated_budget || 0), 0);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(c3x, cardY, cardW, cardH, 2, 2, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text("CLEANING STOPPED", c3x + 3.5, cardY + 6.5);
  doc.setFontSize(13);
  doc.setTextColor(217, 119, 6);
  doc.text(String(kpis.stoppedCount || 0), c3x + 3.5, cardY + 13);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.2);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `washrooms · ${formatRs(waterfall.stoppedDeduction)} of`,
    c3x + 3.5,
    cardY + 17.2,
  );
  doc.text(`${formatRs(stoppedBilled)} deducted`, c3x + 3.5, cardY + 20.2);

  // Card 4: AVG HYGIENE SCORE (with donut ring)
  const c4x = 14 + (cardW + cardGap) * 3;
  const avgScore = kpis.avgHygieneScore;
  const scoreTier = getScoreTier(avgScore);
  const activeItems = lineItems.filter((i) => i.freq_rule_type !== "STOPPED");
  const activeReqDays = activeItems.reduce((s, i) => s + Number(i.required_days || 0), 0);
  const activeCleanedDays = activeItems.reduce((s, i) => s + Number(i.days_cleaned || 0), 0);
  const activeFreqPct =
    activeReqDays > 0 ? Math.round((activeCleanedDays / activeReqDays) * 100) : 0;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(c4x, cardY, cardW, cardH, 2, 2, "FD");
  drawRingGauge(
    doc,
    c4x + 8.5,
    cardY + 11,
    5.8,
    avgScore ? Number(avgScore) * 10 : 0,
    [14, 165, 233],
    avgScore !== null && avgScore !== undefined ? Number(avgScore).toFixed(1) : "N/A",
    scoreTier.label,
  );
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.2);
  doc.setTextColor(100, 116, 139);
  doc.text("AVG HYGIENE", c4x + 16.5, cardY + 6.5);
  doc.text("SCORE", c4x + 16.5, cardY + 9.5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.1);
  doc.text(`${activeItems.length} active washrooms`, c4x + 16.5, cardY + 13.8);
  doc.text(`cleaned on ${activeFreqPct}% of days`, c4x + 16.5, cardY + 17.2);

  // Waterfall Chart Box (y = 72, h = 58)
  const wfY = 72;
  const wfH = 58;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(14, wfY, 182, wfH, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Where the ${formatRs(kpis.totalDeducted)} deduction comes from`,
    18,
    wfY + 6.5,
  );
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(
    isShadowMode
      ? `Amounts per Rs. 100 of each washroom's monthly bill, ${lineItems.length} washrooms`
      : `Contract budget waterfall across ${lineItems.length} washrooms`,
    18,
    wfY + 10.8,
  );

  const totalBilledVal = Math.max(1, Number(waterfall.totalBilled || 0));
  const stoppedVal = Number(waterfall.stoppedDeduction || 0);
  const proRataVal = Number(waterfall.prorataDeduction || 0);
  const missedVal = Number(waterfall.missedDaysDeduction || 0);
  const lowScoreVal = Number(waterfall.lowScoreDeduction || 0);
  const incentiveVal = Number(waterfall.scoreIncentives || 0);
  const netPayVal = Number(waterfall.netPayable || 0);

  const wfBars = [
    { label: "Billed", start: 0, end: totalBilledVal, text: formatRs(totalBilledVal), color: [99, 102, 241] },
    { label: "Stopped\nwashrooms", start: totalBilledVal - stoppedVal, end: totalBilledVal, text: `-${formatRs(stoppedVal)}`, color: [148, 163, 184] },
    { label: "Cleaned <\nhalf the days", start: totalBilledVal - stoppedVal - proRataVal, end: totalBilledVal - stoppedVal, text: `-${formatRs(proRataVal)}`, color: [148, 163, 184] },
    { label: "Missed days", start: totalBilledVal - stoppedVal - proRataVal - missedVal, end: totalBilledVal - stoppedVal - proRataVal, text: `-${formatRs(missedVal)}`, color: [148, 163, 184] },
    { label: "Low scores", start: totalBilledVal - stoppedVal - proRataVal - missedVal - lowScoreVal, end: totalBilledVal - stoppedVal - proRataVal - missedVal, text: `-${formatRs(lowScoreVal)}`, color: [148, 163, 184] },
    { label: "Score\nincentives", start: netPayVal - incentiveVal, end: netPayVal, text: `+${formatRs(incentiveVal)}`, color: [16, 185, 129] },
    { label: "Payable", start: 0, end: netPayVal, text: formatRs(netPayVal), color: [15, 118, 110] },
  ];

  const chartBaseY = wfY + 46;
  const maxBarH = 26;
  const maxScale = Math.max(totalBilledVal, netPayVal, 1);
  const barW = 14;
  const barStep = 23.5;
  const barStartX = 24;

  // Baseline
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.line(20, chartBaseY, 190, chartBaseY);

  wfBars.forEach((b, idx) => {
    const x = barStartX + idx * barStep;
    const yTop = chartBaseY - (b.end / maxScale) * maxBarH;
    const yBot = chartBaseY - (b.start / maxScale) * maxBarH;
    const h = Math.max(1.2, yBot - yTop);

    // Subtle dotted connector to previous bar
    if (idx > 0 && idx < wfBars.length - 1) {
      const prev = wfBars[idx - 1];
      const prevEndY =
        idx === 1
          ? chartBaseY - (prev.end / maxScale) * maxBarH
          : chartBaseY - (prev.start / maxScale) * maxBarH;
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.2);
      if (typeof doc.setLineDashPattern === "function") {
        doc.setLineDashPattern([0.8, 0.8], 0);
      }
      doc.line(x - barStep + barW, prevEndY, x, prevEndY);
      if (typeof doc.setLineDashPattern === "function") {
        doc.setLineDashPattern([], 0);
      }
    }

    doc.setFillColor(...b.color);
    doc.rect(x, yTop, barW, h, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(15, 23, 42);
    doc.text(b.text, x + barW / 2, yTop - 1.5, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.2);
    doc.setTextColor(71, 85, 105);
    const lines = b.label.split("\n");
    lines.forEach((ln, li) => {
      doc.text(ln, x + barW / 2, chartBaseY + 3.5 + li * 3, { align: "center" });
    });
  });

  // Horizontal Bar Chart: Payable by washroom (y = 134)
  const barsBoxY = 134;
  const sortedItems = [...lineItems].sort(
    (a, b) => Number(b.payable_amount || 0) - Number(a.payable_amount || 0),
  );
  const maxBarsOnPage1 = Math.min(sortedItems.length, 18);
  const rowH = 5.4;
  const barsBoxH = 22 + maxBarsOnPage1 * rowH;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(14, barsBoxY, 182, barsBoxH, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    isShadowMode ? "Payable per Rs. 100, by washroom" : "Payable by washroom",
    18,
    barsBoxY + 6.5,
  );
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    "Grey track = full washroom budget. Orange = not cleaned (Rs. 0); grey = <50% days (paid by days); violet = normal rules.",
    18,
    barsBoxY + 10.8,
  );

  const trackX = 72;
  const trackW = 86;
  const maxBudgetVal = Math.max(
    1,
    ...sortedItems.map((i) => Number(i.allocated_budget || 100)),
  );

  sortedItems.slice(0, maxBarsOnPage1).forEach((item, idx) => {
    const ry = barsBoxY + 15 + idx * rowH;
    const budget = Math.max(1, Number(item.allocated_budget || 100));
    const payable = Math.max(0, Number(item.payable_amount || 0));
    const fillW = Math.min(trackW, (payable / maxBudgetVal) * trackW);

    // Label
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.8);
    doc.setTextColor(30, 41, 59);
    const label = sanitizePdfText(item.location_name);
    doc.text(label.length > 32 ? `${label.slice(0, 30)}..` : label, 70, ry + 2.8, {
      align: "right",
    });

    // Grey track
    doc.setFillColor(241, 245, 249);
    doc.rect(trackX, ry, trackW, 3.6, "F");

    // Colored bar
    const barColor =
      item.freq_rule_type === "STOPPED"
        ? [217, 119, 6]
        : item.freq_rule_type === "PRO_RATA"
          ? [100, 116, 139]
          : [99, 102, 241];
    if (fillW > 0) {
      doc.setFillColor(...barColor);
      doc.rect(trackX, ry, fillW, 3.6, "F");
    }

    // Value + Days Cleaned label
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.3);
    doc.setTextColor(15, 23, 42);
    const valText = formatRs(payable);
    doc.text(valText, trackX + fillW + 1.5, ry + 2.8);
    const valW = doc.getTextWidth(valText);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(5.9);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `(${item.days_cleaned}/${item.required_days}d)`,
      trackX + fillW + 1.5 + valW + 1.2,
      ry + 2.8,
    );

    // Status tag on right
    if (item.freq_rule_type === "STOPPED" || item.freq_rule_type === "PRO_RATA") {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(5.8);
      doc.setTextColor(
        item.freq_rule_type === "STOPPED" ? 217 : 100,
        item.freq_rule_type === "STOPPED" ? 119 : 116,
        item.freq_rule_type === "STOPPED" ? 6 : 139,
      );
      doc.text(
        item.freq_rule_type === "STOPPED" ? "NOT CLEANED" : "PAID BY DAYS",
        192,
        ry + 2.8,
        { align: "right" },
      );
    }
  });

  // Vertical dotted reference line at 100% of track
  const refLineTop = barsBoxY + 14.5;
  const refLineBot = barsBoxY + 15 + maxBarsOnPage1 * rowH;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  if (typeof doc.setLineDashPattern === "function") {
    doc.setLineDashPattern([0.8, 0.8], 0);
  }
  doc.line(trackX + trackW, refLineTop, trackX + trackW, refLineBot);
  if (typeof doc.setLineDashPattern === "function") {
    doc.setLineDashPattern([], 0);
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(5.8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    isShadowMode ? "Rs. 100 billed" : "100% budget",
    trackX + trackW,
    refLineBot + 3.2,
    { align: "center" },
  );

  // How to read callout box
  const noteY = Math.min(266, barsBoxY + barsBoxH + 4);
  if (noteY + 14 < 284) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(14, noteY, 182, 12, 1.5, 1.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.8);
    doc.setTextColor(15, 23, 42);
    doc.text(`How this bill is calculated (${allocationInfo.label}):`, 17, noteY + 4.8);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(71, 85, 105);
    doc.text(
      sanitizePdfText(allocationInfo.desc),
      17,
      noteY + 9,
      { maxWidth: 176 },
    );
  }

  // =========================================================================
  // PAGE 2: STOPPED WASHROOMS & ACTIVE WASHROOMS TABLES
  // =========================================================================
  doc.addPage();
  drawPageHeader(doc, {
    orgLabel: orgTitle,
    periodLabel: periodStr,
    rightSub: periodStr,
    companyLogo,
  });

  const stoppedItems = lineItems.filter((i) => i.freq_rule_type === "STOPPED");
  const activeWashrooms = lineItems.filter((i) => i.freq_rule_type !== "STOPPED");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text("Washrooms where cleaning stopped", 14, 27);

  // Amber Callout Banner
  doc.setFillColor(255, 247, 237);
  doc.setDrawColor(253, 186, 116);
  doc.roundedRect(14, 30, 182, 12, 1.5, 1.5, "FD");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(124, 45, 18);
  doc.text(
    stoppedItems.length > 0
      ? `${stoppedItems.length} washroom(s) had 0 completed cleanings during this period and account for ${formatRs(waterfall.stoppedDeduction)} of deductions. Confirm whether any were closed (closed days can be excluded).`
      : "Zero washrooms stopped cleaning during this period — all assigned washrooms had active cleanings.",
    17,
    34.5,
    { maxWidth: 176 },
  );

  let nextY = 45;
  if (stoppedItems.length > 0) {
    autoTable(doc, {
      startY: nextY,
      margin: { left: 14, right: 14 },
      head: [["WASHROOM", "DAYS CLEANED", "SCORE", "TIER", "PAYABLE", "DEDUCTED"]],
      body: [
        ...stoppedItems.map((i) => [
          sanitizePdfText(i.location_name),
          `${i.days_cleaned} / ${i.required_days}`,
          i.avg_score !== null && i.avg_score !== undefined ? Number(i.avg_score).toFixed(1) : "-",
          getScoreTier(i.avg_score).label,
          formatRs(i.payable_amount),
          `-${formatRs(i.deducted_amount)}`,
        ]),
        [
          `Total (${stoppedItems.length})`,
          `0 of ${stoppedItems.reduce((s, i) => s + Number(i.required_days || 0), 0)}`,
          "-",
          "",
          formatRs(stoppedItems.reduce((s, i) => s + Number(i.payable_amount || 0), 0)),
          `-${formatRs(stoppedItems.reduce((s, i) => s + Number(i.deducted_amount || 0), 0))}`,
        ],
      ],
      theme: "plain",
      headStyles: {
        fillColor: [248, 250, 252],
        textColor: [100, 116, 139],
        fontSize: 6.5,
        fontStyle: "bold",
        cellPadding: 1.5,
      },
      bodyStyles: {
        fontSize: 6.8,
        textColor: [30, 41, 59],
        cellPadding: 1.35,
        lineColor: [241, 245, 249],
        lineWidth: { bottom: 0.2 },
      },
      columnStyles: {
        0: { cellWidth: 68, fontStyle: "bold" },
        1: { cellWidth: 24, halign: "right" },
        2: { cellWidth: 16, halign: "right" },
        3: { cellWidth: 28, halign: "center" },
        4: { cellWidth: 23, halign: "right" },
        5: { cellWidth: 23, halign: "right", textColor: [217, 119, 6] },
      },
      didParseCell: (h) => {
        if (h.section === "body" && h.row.index === stoppedItems.length) {
          h.cell.styles.fontStyle = "bold";
          h.cell.styles.fillColor = [248, 250, 252];
          h.cell.styles.lineColor = [203, 213, 225];
          h.cell.styles.lineWidth = { top: 0.3, bottom: 0.3 };
        }
        if (h.section === "body" && h.column.index === 3 && h.row.index < stoppedItems.length) {
          h.cell.text = [""];
        }
      },
      didDrawCell: (h) => {
        if (h.section === "body" && h.column.index === 3 && h.row.index < stoppedItems.length) {
          const item = stoppedItems[h.row.index];
          const tier = getScoreTier(item?.avg_score);
          const pillW = Math.min(24, doc.getTextWidth(tier.label) + 5);
          const pillH = 3.8;
          const px = h.cell.x + (h.cell.width - pillW) / 2;
          const py = h.cell.y + (h.cell.height - pillH) / 2;
          doc.setFillColor(...tier.bg);
          doc.setDrawColor(...tier.border);
          doc.setLineWidth(0.2);
          doc.roundedRect(px, py, pillW, pillH, 1.8, 1.8, "FD");
          doc.setFont("helvetica", "bold");
          doc.setFontSize(5.8);
          doc.setTextColor(...tier.text);
          doc.text(tier.label, h.cell.x + h.cell.width / 2, py + 2.65, { align: "center" });
        }
      },
    });
    nextY = (doc.lastAutoTable?.finalY || 90) + 6;
  }

  // Active Washrooms Table
  if (nextY > 235) {
    doc.addPage();
    drawPageHeader(doc, { orgLabel: orgTitle, periodLabel: periodStr, rightSub: periodStr, companyLogo });
    nextY = 27;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text("Active washrooms", 14, nextY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `The ${activeWashrooms.length} active washroom(s) would be paid ${formatRs(activeWashrooms.reduce((s, i) => s + Number(i.payable_amount || 0), 0))} of ${formatRs(activeWashrooms.reduce((s, i) => s + Number(i.allocated_budget || 0), 0))}.`,
    14,
    nextY + 4.5,
  );

  if (activeWashrooms.length > 0) {
    autoTable(doc, {
      startY: nextY + 7,
      margin: { left: 14, right: 14, bottom: 18 },
      showHead: "everyPage",
      head: [
        ["WASHROOM", "DAYS", "FREQ.", "SCORE", "TIER", "SCORE PAYOUT", "FREQ. DEDUCTION", "PAYABLE"],
      ],
      body: [
        ...activeWashrooms.map((i) => [
          sanitizePdfText(i.location_name),
          `${i.days_cleaned}/${i.required_days}`,
          `${i.frequency_pct}%`,
          i.avg_score !== null && i.avg_score !== undefined ? Number(i.avg_score).toFixed(1) : "-",
          getScoreTier(i.avg_score).label,
          `${i.score_band_pct}%`,
          i.freq_rule_type === "PRO_RATA"
            ? "Paid by Days"
            : `-${i.freq_deduction_pct}%`,
          formatRs(i.payable_amount),
        ]),
        [
          `Total (${activeWashrooms.length})`,
          `${activeCleanedDays} of ${activeReqDays}`,
          `${activeFreqPct}%`,
          avgScore !== null && avgScore !== undefined ? `${Number(avgScore).toFixed(1)} avg` : "-",
          "",
          "",
          "",
          formatRs(activeWashrooms.reduce((s, i) => s + Number(i.payable_amount || 0), 0)),
        ],
      ],
      theme: "plain",
      headStyles: {
        fillColor: [248, 250, 252],
        textColor: [100, 116, 139],
        fontSize: 6.4,
        fontStyle: "bold",
        cellPadding: 1.5,
      },
      bodyStyles: {
        fontSize: 6.8,
        textColor: [30, 41, 59],
        cellPadding: 1.35,
        lineColor: [241, 245, 249],
        lineWidth: { bottom: 0.2 },
      },
      columnStyles: {
        0: { cellWidth: 56, fontStyle: "bold" },
        1: { cellWidth: 16, halign: "right" },
        2: { cellWidth: 14, halign: "right" },
        3: { cellWidth: 14, halign: "right" },
        4: { cellWidth: 22, halign: "center" },
        5: { cellWidth: 20, halign: "right" },
        6: { cellWidth: 22, halign: "right" },
        7: { cellWidth: 18, halign: "right", fontStyle: "bold" },
      },
      didParseCell: (h) => {
        if (h.section === "body" && h.row.index === activeWashrooms.length) {
          h.cell.styles.fontStyle = "bold";
          h.cell.styles.fillColor = [248, 250, 252];
          h.cell.styles.lineColor = [203, 213, 225];
          h.cell.styles.lineWidth = { top: 0.3, bottom: 0.3 };
        }
        if (h.section === "body" && h.column.index === 4 && h.row.index < activeWashrooms.length) {
          h.cell.text = [""];
        }
      },
      didDrawCell: (h) => {
        if (h.section === "body" && h.column.index === 4 && h.row.index < activeWashrooms.length) {
          const item = activeWashrooms[h.row.index];
          const tier = getScoreTier(item?.avg_score);
          const pillW = Math.min(20, doc.getTextWidth(tier.label) + 4.5);
          const pillH = 3.8;
          const px = h.cell.x + (h.cell.width - pillW) / 2;
          const py = h.cell.y + (h.cell.height - pillH) / 2;
          doc.setFillColor(...tier.bg);
          doc.setDrawColor(...tier.border);
          doc.setLineWidth(0.2);
          doc.roundedRect(px, py, pillW, pillH, 1.8, 1.8, "FD");
          doc.setFont("helvetica", "bold");
          doc.setFontSize(5.7);
          doc.setTextColor(...tier.text);
          doc.text(tier.label, h.cell.x + h.cell.width / 2, py + 2.65, { align: "center" });
        }
      },
    });
  }

  // =========================================================================
  // PAGE 3: HOW THE BILL IS CALCULATED, FINDINGS & DATA NOTES
  // =========================================================================
  doc.addPage();
  drawPageHeader(doc, {
    orgLabel: orgTitle,
    periodLabel: periodStr,
    rightSub: periodStr,
    companyLogo,
  });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text("How the bill is calculated", 14, 27);

  // Left Card: SLA Targets
  autoTable(doc, {
    startY: 30,
    margin: { left: 14, right: 108 },
    head: [["SLA Parameter", "Target / Setting"]],
    body: [
      ["Cleaning frequency", `1 completed cleaning per washroom per day (${period.totalPeriodDays || 0} days)`],
      ["Avg SaafAI Hygiene Score", "7.0 or higher (Good / Pass)"],
      ["Allocation Granularity", sanitizePdfText(allocationInfo.granularityLabel)],
      ["Billing Mode", sanitizePdfText(allocationInfo.billingModeLabel)],
      ["Cap at 100%", contract?.cap_at_100_percent ? "Yes (Max 100%)" : "No (105% Bonus Allowed)"],
    ],
    theme: "grid",
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontSize: 7.2, fontStyle: "bold" },
    bodyStyles: { fontSize: 7.2, textColor: [30, 41, 59], cellPadding: 2.2 },
    columnStyles: { 0: { cellWidth: 36, fontStyle: "bold" }, 1: { cellWidth: 52 } },
  });
  const leftEndY = doc.lastAutoTable?.finalY || 80;

  // Right Card: Score Bands + Frequency Deductions
  const ruleRows = [
    ...scoreBands.map((b, idx) => {
      const min = Number(b.minScore || 0);
      const prevMin = idx > 0 ? Number(scoreBands[idx - 1].minScore) : null;
      const range =
        idx === 0
          ? `Score >= ${min.toFixed(1)}`
          : min === 0
            ? `Score < ${prevMin?.toFixed(1) ?? "6.0"}`
            : `Score ${min.toFixed(1)} - ${(prevMin - 0.1).toFixed(1)}`;
      return [range, `${b.payoutPct}% (${b.tier || "Tier"})`];
    }),
    [`Freq ${freqBands.fullMinPct}% - 100%`, "0% deduction"],
    [`Freq ${freqBands.minorMinPct}% - ${freqBands.fullMinPct - 1}%`, `-${freqBands.minorDeductionPct}% deduction`],
    [`Freq ${freqBands.moderateMinPct}% - ${freqBands.minorMinPct - 1}%`, `-${freqBands.moderateDeductionPct}% deduction`],
    [`Freq < ${freqBands.proRataCutoffPct}%`, "Paid by Days: Score% x (Days / Req)"],
    ["Freq 0% (0 days)", "0% payable (Not Cleaned)"],
  ];

  autoTable(doc, {
    startY: 30,
    margin: { left: 106, right: 14 },
    head: [["Condition", "Payout / Deduction"]],
    body: ruleRows,
    theme: "grid",
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontSize: 7.2, fontStyle: "bold" },
    bodyStyles: { fontSize: 7.2, textColor: [30, 41, 59], cellPadding: 1.9 },
    columnStyles: { 0: { cellWidth: 44, fontStyle: "bold" }, 1: { cellWidth: 46, halign: "right" } },
  });
  const rightEndY = doc.lastAutoTable?.finalY || 90;

  const exclY = Math.max(leftEndY, rightEndY) + 5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, exclY, 182, 11, 1.5, 1.5, "FD");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text(
    "No cleaning, no payment. Days logged as exclusions (water outage, closure by the department) are removed from the required count, so contractors are not penalised for them.",
    17,
    exclY + 4.5,
    { maxWidth: 176 },
  );

  // Findings (Auto-Generated from actual billData)
  const findingsY = exclY + 18;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text("Findings", 14, findingsY);

  const findings = [
    `${stoppedItems.length} washroom(s) had zero completed cleanings and lose ${formatRs(waterfall.stoppedDeduction)}.`,
    proRataCountList(lineItems),
    `Frequency across active washrooms is ${activeCleanedDays} of ${activeReqDays} required days (${activeFreqPct}%).`,
    `Average AI Hygiene Score across active washrooms is ${avgScore !== null && avgScore !== undefined ? Number(avgScore).toFixed(2) : "N/A"} / 10.`,
  ].filter(Boolean);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  let fy = findingsY + 6;
  for (const f of findings) {
    doc.text(`•  ${sanitizePdfText(f)}`, 16, fy, { maxWidth: 178 });
    fy += 6.5;
  }

  // Data Notes
  const dnY = fy + 4;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text("Data notes", 14, dnY);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.6);
  doc.setTextColor(71, 85, 105);
  doc.text(
    "Scores are averaged per completed cleaning; a cleaning with no AI score is shown as '-' and excluded from the average (never counted as 0). Contractors may dispute or refuse any deduction within the configured dispute window via the SaafAI Dashboard.",
    14,
    dnY + 5.5,
    { maxWidth: 182 },
  );

  // Footers across all pages
  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    drawPageFooter(doc, i, pageCount, generatedDate);
  }

  return pdfToBuffer(doc);
}

function proRataCountList(lineItems) {
  const proRata = lineItems.filter((i) => i.freq_rule_type === "PRO_RATA");
  if (proRata.length === 0) return null;
  const names = proRata
    .slice(0, 3)
    .map((i) => i.location_name)
    .join(", ");
  return `${proRata.length} washroom(s) (${names}${proRata.length > 3 ? ", ..." : ""}) were cleaned on fewer than half the days and are paid only for days cleaned.`;
}
