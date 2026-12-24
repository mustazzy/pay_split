import { NextResponse } from "next/server";
import { authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { getOnboardingStatus } from "@/lib/onboarding/service";

export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const onboarding = await getOnboardingStatus(session.user.id);
    return NextResponse.json({ data: { onboarding } });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
