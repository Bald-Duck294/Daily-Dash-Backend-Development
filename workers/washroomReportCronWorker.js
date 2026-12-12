import "dotenv/config";
import cron from "node-cron";
import { sendWashroomReportEmail } from "../services/washroomReportEmailService.js";

let isSendingReport = false;

export async function runWashroomReportCronCycle(options = {}) {
  if (isSendingReport) {
    console.log("⏳ [WASHROOM REPORT CRON] Previous run still in progress. Skipping.");
    return { success: false, skipped: true, message: "Previous run in progress" };
  }

  isSendingReport = true;
  try {
    const companyId = Number(
      options.companyId || process.env.REPORT_CRON_COMPANY_ID || 93,
    );
    console.log(
      `📧 [WASHROOM REPORT CRON] Generating & emailing All Washrooms Report PDF for Company #${companyId}...`,
    );
    const result = await sendWashroomReportEmail({
      companyId,
      startDate: options.startDate || null,
      endDate: options.endDate || null,
      overrideEmails: options.overrideEmails || null,
    });
    console.log("✅ [WASHROOM REPORT CRON] Result:", result);
    return result;
  } catch (error) {
    console.error("❌ [WASHROOM REPORT CRON] Error:", error);
    return { success: false, error: error.message };
  } finally {
    isSendingReport = false;
  }
}

export function startWashroomReportCronWorker() {
  const schedule = process.env.REPORT_CRON_SCHEDULE || "0 20 * * *";
  const companyId = Number(process.env.REPORT_CRON_COMPANY_ID || 93);

  console.log(
    `⏰ [WASHROOM REPORT CRON] Scheduling daily All Washrooms Report PDF for Company #${companyId} (${schedule} Asia/Kolkata)`,
  );

  return cron.schedule(
    schedule,
    async () => {
      await runWashroomReportCronCycle({ companyId });
    },
    { timezone: "Asia/Kolkata" },
  );
}
