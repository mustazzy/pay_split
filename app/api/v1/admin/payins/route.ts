import { NextResponse } from "next/server";
import { z } from "zod";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { AdminPayInError, createAdminPayIn } from "@/lib/admin/payins";
import { requireAdmin } from "@/lib/auth/guards";
import { fieldErrors } from "@/lib/auth/validation";
import { consumeRateLimit } from "@/lib/rate-limit";

const PAYIN_LIMIT = { limit: 10, windowSeconds: 60 } as const;

const createPayInSchema = z.object({
  userId: z.string({ error: "Select a user." }).trim().min(1, "Select a user.").max(128),
  amountMinor: z
    .number({ error: "Enter a salary amount." })
    .int("Amount must be in whole kobo.")
    .positive("Enter a salary amount greater than zero."),
});

function payInErrorResponse(error: AdminPayInError): NextResponse {
  return apiError(error.status, error.code, error.message, error.fields);
}

export async function POST(request: Request) {
  try {
    const session = await requireAdmin(request);
    const rateLimit = await consumeRateLimit(
      `admin:payin:${session.user.id}`,
      PAYIN_LIMIT,
    );
    if (!rateLimit.allowed) {
      const limited = apiError(
        429,
        "RATE_LIMITED",
        "Too many pay-in attempts. Wait a moment and try again.",
      );
      limited.headers.set("Retry-After", String(rateLimit.retryAfterSeconds));
      return limited;
    }

    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = createPayInSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const result = await createAdminPayIn({
      adminUserId: session.user.id,
      userId: parsed.data.userId,
      amountMinor: parsed.data.amountMinor,
      idempotencyKey: request.headers.get("idempotency-key"),
    });

    return NextResponse.json(
      { data: result },
      { status: result.created ? 201 : 200 },
    );
  } catch (error) {
    if (error instanceof AdminPayInError) {
      return payInErrorResponse(error);
    }
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
