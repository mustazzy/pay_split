import { NextResponse } from "next/server";
import { scheduleBackgroundTask } from "@/lib/jobs/scheduler";
import { processJob } from "@/lib/jobs/worker";
import {
  hePaidWebhookErrorResponse,
  receiveHePaidWebhook,
} from "@/lib/hepaid/webhook-service";

export async function POST(request: Request) {
  try {
    const rawBody = new Uint8Array(await request.arrayBuffer());
    const result = await receiveHePaidWebhook(rawBody, request.headers);

    if (result.jobId) {
      const jobId = result.jobId;
      scheduleBackgroundTask(async () => {
        await processJob(jobId);
      });
    }

    return NextResponse.json({
      data: {
        received: true,
        ...(result.duplicate ? { duplicate: true } : {}),
      },
    });
  } catch (error) {
    const webhookError = hePaidWebhookErrorResponse(error);
    if (webhookError) return webhookError;
    throw error;
  }
}
