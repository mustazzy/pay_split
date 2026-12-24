import { NextResponse } from "next/server";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import { validatePhoneForCountry } from "@/lib/profile/countries";
import { getProfile, saveProfile } from "@/lib/profile/service";
import { profileUpdateSchema } from "@/lib/profile/validation";

export async function GET(request: Request) {
  try {
    const session = await requireUser(request);
    const profile = await getProfile(session.user.id);
    return NextResponse.json({ data: { profile } });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireUser(request);
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = profileUpdateSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const phoneCheck = validatePhoneForCountry(
      parsed.data.countryCode,
      parsed.data.phone,
    );
    if (!phoneCheck.ok) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        { phone: phoneCheck.error },
      );
    }

    const profile = await saveProfile(session.user.id, {
      countryCode: parsed.data.countryCode,
      phone: parsed.data.phone,
      phoneE164: phoneCheck.phoneE164,
      expectedSalaryDay: parsed.data.expectedSalaryDay,
    });
    return NextResponse.json({ data: { profile } });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
