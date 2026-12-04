import {
  jsPDF,
  autoTable,
  XLSX,
  pdfToBuffer,
  workbookToBuffer,
} from "./shared.js";

export const exportZoneWiseToPDF = (data = [], metadata = {}) => {
  const doc = new jsPDF("l", "mm", "a4");
  const reportTitle =
    metadata.dynamic_report_name || metadata.report_type || "Zone-wise Report";

  doc.setFontSize(18);
  doc.setTextColor(37, 99, 235);
  doc.text(reportTitle, 14, 15);

  doc.setFontSize(10);
  doc.setTextColor(100);
  const metadataY = 25;
  doc.text(`Organization: ${metadata.organization || "N/A"}`, 14, metadataY);
  doc.text(`Zone: ${metadata.zone || "All Zones"}`, 14, metadataY + 5);
  doc.text(
    `Date Range: ${metadata.date_range?.start || "N/A"} to ${metadata.date_range?.end || "N/A"}`,
    14,
    metadataY + 10,
  );
  doc.text(
    `Generated On: ${new Date(metadata.generated_on || Date.now()).toLocaleString()}`,
    14,
    metadataY + 15,
  );

  doc.text(
    `Total Locations: ${metadata.total_locations ?? data.length} | Total Reviews: ${metadata.total_reviews ?? 0} | Avg Score: ${(metadata.average_score_overall || 0).toFixed(2)}`,
    14,
    metadataY + 20,
  );

  const tableData = data.map((row, index) => [
    index + 1,
    row.location_name || "N/A",
    row.address && row.address !== "N/A" ? row.address : "No address",
    row.cleaner_name || "N/A",
    (Number(row.current_score) || 0).toFixed(2),
    (Number(row.average_rating) || 0).toFixed(2),
    row.review_status || "N/A",
    row.last_review_date
      ? new Date(row.last_review_date).toLocaleDateString()
      : "Never",
    row.facility_company || "N/A",
    row.latitude && row.longitude
      ? `${Number(row.latitude).toFixed(4)}, ${Number(row.longitude).toFixed(4)}`
      : "N/A",
  ]);

  autoTable(doc, {
    head: [
      [
        "#",
        "Location",
        "Address",
        "Cleaner",
        "Current Score",
        "Avg Rating",
        "Status",
        "Last Review",
        "Facility Company",
        "Coordinates",
      ],
    ],
    body: tableData,
    startY: metadataY + 25,
    theme: "grid",
    headStyles: {
      fillColor: [37, 99, 235],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8,
    },
    bodyStyles: {
      fontSize: 7,
      textColor: [50, 50, 50],
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 14, right: 14 },
  });

  return pdfToBuffer(doc);
};

export const exportZoneWiseToExcel = (data = [], metadata = {}) => {
  const reportTitle =
    metadata.dynamic_report_name || metadata.report_type || "Zone-wise Report";

  const headerRows = [
    [reportTitle],
    [],
    ["Organization", metadata.organization || "N/A"],
    ["Zone", metadata.zone || "All Zones"],
    [
      "Date Range",
      `${metadata.date_range?.start || "N/A"} to ${metadata.date_range?.end || "N/A"}`,
    ],
    [
      "Generated On",
      new Date(metadata.generated_on || Date.now()).toLocaleString(),
    ],
    ["Total Locations", metadata.total_locations ?? data.length],
    ["Total Reviews", metadata.total_reviews ?? 0],
    ["Average Score", (metadata.average_score_overall || 0).toFixed(2)],
    ["Average Rating", (metadata.average_rating_overall || 0).toFixed(2)],
    [],
  ];

  const tableHeaders = [
    "#",
    "Location Name",
    "Address",
    "City",
    "State",
    "Zone",
    "Cleaner Name",
    "Cleaner Phone",
    "Current Score",
    "Average Rating",
    "Hygiene Score Count",
    "Review Status",
    "Last Review Date",
    "Total Reviews",
    "Unique Cleaners",
    "Facility Company",
    "Latitude",
    "Longitude",
    "Google Maps Link",
  ];

  const tableData = data.map((row, index) => [
    index + 1,
    row.location_name || "N/A",
    row.address && row.address !== "N/A" ? row.address : "",
    row.city && row.city !== "N/A" ? row.city : "",
    row.state && row.state !== "N/A" ? row.state : "",
    row.zone || "",
    row.cleaner_name || "",
    row.cleaner_phone && row.cleaner_phone !== "N/A" ? row.cleaner_phone : "",
    (Number(row.current_score) || 0).toFixed(2),
    (Number(row.average_rating) || 0).toFixed(2),
    row.hygiene_score_count ?? 0,
    row.review_status || "",
    row.last_review_date
      ? new Date(row.last_review_date).toLocaleDateString()
      : "",
    row.total_reviews ?? 0,
    row.unique_cleaners ?? 0,
    row.facility_company || "",
    row.latitude || "",
    row.longitude || "",
    row.latitude && row.longitude
      ? `https://www.google.com/maps?q=${row.latitude},${row.longitude}`
      : "",
  ]);

  const worksheetData = [...headerRows, tableHeaders, ...tableData];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(worksheetData);

  ws["!cols"] = [
    { wch: 5 },
    { wch: 25 },
    { wch: 35 },
    { wch: 15 },
    { wch: 15 },
    { wch: 20 },
    { wch: 20 },
    { wch: 15 },
    { wch: 12 },
    { wch: 12 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 12 },
    { wch: 12 },
    { wch: 25 },
    { wch: 12 },
    { wch: 12 },
    { wch: 50 },
  ];

  ws["A1"].s = {
    font: { bold: true, sz: 16, color: { rgb: "2563EB" } },
    alignment: { horizontal: "center" },
  };

  ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 18 } }];

  XLSX.utils.book_append_sheet(wb, ws, "Zone Report");
  return workbookToBuffer(wb);
};
