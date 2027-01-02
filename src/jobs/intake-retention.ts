import cron from "node-cron";
import { prisma } from "../config/index.js";
import { withDistributedLock } from "../helpers/jobLock.js";

const JOB_LOCK_TTL_MS = 15 * 60 * 1000;

function retentionDays(): number | null {
  const raw = process.env.INTAKE_DOC_RETENTION_DAYS;
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

/**
 * Retention for sensitive intake documents.
 * Disabled by default. Set INTAKE_DOC_RETENTION_DAYS to enable.
 * (Passport/contact redaction beyond attachments should be handled per policy.)
 */
export function intakeRetentionJob() {
  const days = retentionDays();
  if (!days) {
    console.log("Intake retention job disabled (set INTAKE_DOC_RETENTION_DAYS to enable)");
    return;
  }

  cron.schedule(
    "30 3 * * *",
    async () => {
      await withDistributedLock("intake-retention", JOB_LOCK_TTL_MS, async () => {
        try {
          const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
          const result = await prisma.serviceIntake.updateMany({
            where: {
              createdAt: { lt: cutoff },
              attachments: { isEmpty: false },
            },
            data: {
              attachments: [],
            },
          });
          if (result.count > 0) {
            console.log(
              `✓ Intake retention: cleared attachments for ${result.count} old intake(s)`,
            );
          }
        } catch (error) {
          console.error("Intake retention job failed", error);
        }
      });
    },
    { timezone: "Africa/Accra" },
  );
  console.log(`✓ Intake retention cron job initialized (daily, ${days} days)`);
}
