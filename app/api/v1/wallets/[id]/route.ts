import { NextResponse } from "next/server";
import { z } from "zod";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { walletErrorResponse } from "@/lib/wallets/errors";
import {
  deleteWallet,
  getWalletDetail,
  updateWallet,
} from "@/lib/wallets/service";
import { updateWalletSchema } from "@/lib/wallets/validation";

const walletIdSchema = z.string().uuid();

function invalidWalletId() {
  return apiError(
    400,
    "VALIDATION_ERROR",
    "Please check the highlighted fields.",
    { walletId: "Enter a valid wallet id." },
  );
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedId = walletIdSchema.safeParse(id);
    if (!parsedId.success) return invalidWalletId();

    const url = new URL(request.url);
    const limitParam = url.searchParams.get("activityLimit");
    const activityLimit =
      limitParam !== null && /^\d+$/.test(limitParam)
        ? Number(limitParam)
        : undefined;

    const wallet = await getWalletDetail(session.user.id, parsedId.data, {
      activityLimit,
    });
    return NextResponse.json({ data: { wallet } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const walletError = walletErrorResponse(error);
    if (walletError) return walletError;
    throw error;
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedId = walletIdSchema.safeParse(id);
    if (!parsedId.success) return invalidWalletId();

    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = updateWalletSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const wallet = await updateWallet({
      userId: session.user.id,
      walletId: parsedId.data,
      ...parsed.data,
    });
    return NextResponse.json({ data: { wallet } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const walletError = walletErrorResponse(error);
    if (walletError) return walletError;
    throw error;
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedId = walletIdSchema.safeParse(id);
    if (!parsedId.success) return invalidWalletId();

    const wallet = await deleteWallet(session.user.id, parsedId.data);
    return NextResponse.json({ data: { wallet } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const walletError = walletErrorResponse(error);
    if (walletError) return walletError;
    throw error;
  }
}
