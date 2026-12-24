import { NextResponse } from "next/server";
import { z } from "zod";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { beneficiaryErrorResponse } from "@/lib/beneficiaries/errors";
import {
  deleteBeneficiary,
  getBeneficiaryDetail,
  updateBeneficiary,
} from "@/lib/beneficiaries/service";
import { updateBeneficiarySchema } from "@/lib/beneficiaries/validation";

const beneficiaryIdSchema = z.string().uuid();

function invalidBeneficiaryId() {
  return apiError(
    400,
    "VALIDATION_ERROR",
    "Please check the highlighted fields.",
    { beneficiaryId: "Enter a valid beneficiary id." },
  );
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireUser(request);
    const { id } = await params;
    const parsedId = beneficiaryIdSchema.safeParse(id);
    if (!parsedId.success) return invalidBeneficiaryId();

    const url = new URL(request.url);
    const limitParam = url.searchParams.get("transferLimit");
    const recentTransferLimit =
      limitParam !== null && /^\d+$/.test(limitParam)
        ? Number(limitParam)
        : undefined;

    const beneficiary = await getBeneficiaryDetail(
      session.user.id,
      parsedId.data,
      { recentTransferLimit },
    );
    return NextResponse.json({ data: { beneficiary } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const beneficiaryError = beneficiaryErrorResponse(error);
    if (beneficiaryError) return beneficiaryError;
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
    const parsedId = beneficiaryIdSchema.safeParse(id);
    if (!parsedId.success) return invalidBeneficiaryId();

    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = updateBeneficiarySchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const beneficiary = await updateBeneficiary({
      userId: session.user.id,
      beneficiaryId: parsedId.data,
      ...parsed.data,
    });
    return NextResponse.json({ data: { beneficiary } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const beneficiaryError = beneficiaryErrorResponse(error);
    if (beneficiaryError) return beneficiaryError;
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
    const parsedId = beneficiaryIdSchema.safeParse(id);
    if (!parsedId.success) return invalidBeneficiaryId();

    const beneficiary = await deleteBeneficiary(
      session.user.id,
      parsedId.data,
    );
    return NextResponse.json({ data: { beneficiary } });
  } catch (error) {
    const authz = authzErrorResponse(error);
    if (authz) return authz;
    const beneficiaryError = beneficiaryErrorResponse(error);
    if (beneficiaryError) return beneficiaryError;
    throw error;
  }
}
