import { NextResponse } from "next/server";
import { authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { transferErrorResponse } from "@/lib/transfers/errors";
import { listBanks } from "@/lib/transfers/service";

export async function GET(request: Request) {
  try {
    await requireUser(request);
    const url = new URL(request.url);
    const currency = url.searchParams.get("currency") ?? undefined;
    const banks = await listBanks({ currency });
    return NextResponse.json({ data: { banks } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const transferError = transferErrorResponse(error);
    if (transferError) return transferError;
    throw error;
  }
}
