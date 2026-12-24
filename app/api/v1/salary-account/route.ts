import { NextResponse } from "next/server";
import { authzErrorResponse } from "@/lib/api/http";
import { requireUser } from "@/lib/auth/guards";
import { kycEligibilityErrorResponse } from "@/lib/kyc/eligibility";
import { salaryAccountErrorResponse } from "@/lib/salary-accounts/errors";
import {
  getSalaryAccountForUser,
  provisionSalaryAccount,
} from "@/lib/salary-accounts/service";

export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const url = new URL(request.url);
    const refreshParam = url.searchParams.get("refresh");
    const refresh = refreshParam === "1" || refreshParam === "true";
    const salaryAccount = await getSalaryAccountForUser(session.user.id, {
      refresh,
    });
    return NextResponse.json({ data: { salaryAccount } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const salaryError = salaryAccountErrorResponse(error);
    if (salaryError) return salaryError;
    throw error;
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireUser(request);
    const result = await provisionSalaryAccount(session.user.id);
    return NextResponse.json(
      { data: { salaryAccount: result.salaryAccount } },
      { status: result.created ? 201 : 200 },
    );
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const eligibility = kycEligibilityErrorResponse(error);
    if (eligibility) return eligibility;
    const salaryError = salaryAccountErrorResponse(error);
    if (salaryError) return salaryError;
    throw error;
  }
}
