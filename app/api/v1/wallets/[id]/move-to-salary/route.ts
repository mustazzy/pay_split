import { NextResponse } from "next/server";
import { z } from "zod";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { kycEligibilityErrorResponse } from "@/lib/kyc/eligibility";
import { walletErrorResponse } from "@/lib/wallets/errors";
import { moveWalletToSalary } from "@/lib/wallets/move-to-salary";

const walletIdSchema = z.string().uuid();

const moveSchema = z.object({
  amountMinor: z
    .number()
    .int()
    .positive()
    .max(Number.MAX_SAFE_INTEGER),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedWalletId = walletIdSchema.safeParse(id);
    if (!parsedWalletId.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        { walletId: "Enter a valid wallet id." },
      );
    }

    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = moveSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const result = await moveWalletToSalary({
      userId: session.user.id,
      walletId: parsedWalletId.data,
      amountMinor: parsed.data.amountMinor,
      idempotencyKey: request.headers.get("idempotency-key"),
    });
    return NextResponse.json(
      {
        data: {
          movement: result.movement,
          walletBalance: result.walletBalance,
          salaryBalance: result.salaryBalance,
        },
      },
      { status: result.created ? 201 : 200 },
    );
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const eligibility = kycEligibilityErrorResponse(error);
    if (eligibility) return eligibility;
    const walletError = walletErrorResponse(error);
    if (walletError) return walletError;
    throw error;
  }
}
