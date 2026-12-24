import { NextResponse } from "next/server";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { walletErrorResponse } from "@/lib/wallets/errors";
import { createWallet, listWallets } from "@/lib/wallets/service";
import { createWalletSchema } from "@/lib/wallets/validation";

export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const wallets = await listWallets(session.user.id);
    return NextResponse.json({ data: { wallets } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const walletError = walletErrorResponse(error);
    if (walletError) return walletError;
    throw error;
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireUser(request);
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = createWalletSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const wallet = await createWallet({
      userId: session.user.id,
      ...parsed.data,
    });
    return NextResponse.json({ data: { wallet } }, { status: 201 });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const walletError = walletErrorResponse(error);
    if (walletError) return walletError;
    throw error;
  }
}
