import { NextResponse } from "next/server";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { fieldErrors } from "@/lib/auth/validation";
import { requireUser } from "@/lib/auth/guards";
import {
  getProfile,
  updateNotificationPreferences,
} from "@/lib/profile/service";
import { notificationPreferencesUpdateSchema } from "@/lib/profile/validation";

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

    const parsed = notificationPreferencesUpdateSchema.safeParse(
      parsedBody.body,
    );
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const profile = await updateNotificationPreferences(
      session.user.id,
      parsed.data,
    );
    return NextResponse.json({ data: { profile } });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
