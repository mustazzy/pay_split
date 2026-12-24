import { NextResponse } from "next/server";
import { kycErrorResponse } from "@/lib/kyc/errors";
import { handleProviderWebhook } from "@/lib/kyc/service";

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const result = await handleProviderWebhook(rawBody, request.headers);
    return NextResponse.json({ data: result });
  } catch (error) {
    const kycError = kycErrorResponse(error);
    if (kycError) return kycError;
    throw error;
  }
}
