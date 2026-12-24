import { NextResponse } from "next/server";
import { authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { transferErrorResponse } from "@/lib/transfers/errors";
import { resolveBankAccount } from "@/lib/transfers/service";

export async function GET(request: Request) {
  try {
    await requireUser(request);
    const url = new URL(request.url);
    const account = await resolveBankAccount({
      bankCode: url.searchParams.get("bankCode") ?? "",
      accountNumber: url.searchParams.get("accountNumber") ?? "",
      currency: url.searchParams.get("currency") ?? undefined,
    });
    return NextResponse.json({ data: { account } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const transferError = transferErrorResponse(error);
    if (transferError) return transferError;
    throw error;
  }
}
