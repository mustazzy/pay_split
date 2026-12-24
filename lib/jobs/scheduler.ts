import "server-only";
import { after } from "next/server";

export type BackgroundTaskScheduler = (task: () => Promise<void>) => void;

let schedulerOverride: BackgroundTaskScheduler | null = null;

/**
 * Test seam: swap the post-response scheduler. Pass null to restore Next's
 * request-scoped `after()`.
 */
export function setBackgroundTaskScheduler(
  scheduler: BackgroundTaskScheduler | null,
): void {
  schedulerOverride = scheduler;
}

/**
 * Run a best-effort task after the HTTP response is sent. Durable state (the
 * `jobs` row) is already committed before scheduling, so if the process stops
 * the pending job can still be picked up by the cron runner.
 */
export function scheduleBackgroundTask(task: () => Promise<void>): void {
  if (schedulerOverride) {
    schedulerOverride(task);
    return;
  }
  try {
    after(async () => {
      try {
        await task();
      } catch {
        // Durable job state records the failure for retry.
      }
    });
  } catch {
    // Outside a Next request scope, run detached. The durable job row remains
    // available for retry if this process exits first.
    void (async () => {
      try {
        await task();
      } catch {
        // Same as above: failure is recorded on the job row.
      }
    })();
  }
}
