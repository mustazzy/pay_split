import { NextResponse } from "next/server";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { beneficiaryErrorResponse } from "@/lib/beneficiaries/errors";
import {
  createBeneficiary,
  listBeneficiaries,
} from "@/lib/beneficiaries/service";
import { createBeneficiarySchema } from "@/lib/beneficiaries/validation";

export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const beneficiaries = await listBeneficiaries(session.user.id);
    return NextResponse.json({ data: { beneficiaries } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const beneficiaryError = beneficiaryErrorResponse(error);
    if (beneficiaryError) return beneficiaryError;
    throw error;
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireUser(request);
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = createBeneficiarySchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const beneficiary = await createBeneficiary({
      userId: session.user.id,
      ...parsed.data,
    });
    return NextResponse.json({ data: { beneficiary } }, { status: 201 });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const beneficiaryError = beneficiaryErrorResponse(error);
    if (beneficiaryError) return beneficiaryError;
    throw error;
  }
}
