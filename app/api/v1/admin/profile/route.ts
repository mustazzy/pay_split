import { NextResponse } from "next/server";
import {
  apiError,
  authzErrorResponse,
  readJsonBody,
} from "@/lib/api/http";
import { getAdminProfile, updateAdminProfile } from "@/lib/admin/service";
import { adminProfileUpdateSchema } from "@/lib/admin/validation";
import { requireAdmin } from "@/lib/auth/guards";
import { fieldErrors } from "@/lib/auth/validation";
import { getDb } from "@/lib/db";
import { writeAuditLog } from "@/lib/security/audit";

export async function GET(request: Request) {
  try {
    const session = await requireAdmin(request);
    const profile = await getAdminProfile(session.user.id);
    if (!profile) {
      return apiError(404, "NOT_FOUND", "Admin profile not found.");
    }
    return NextResponse.json({ data: { profile } });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireAdmin(request);
    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const parsed = adminProfileUpdateSchema.safeParse(parsedBody.body);
    if (!parsed.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        "Please check the highlighted fields.",
        fieldErrors(parsed.error),
      );
    }

    const profile = await updateAdminProfile(session.user.id, parsed.data);
    await writeAuditLog(getDb(), {
      actorType: "admin",
      actorId: session.user.id,
      action: "admin.profile_updated",
      entityType: "user",
      entityId: session.user.id,
      metadata: { fields: Object.keys(parsed.data).sort() },
      ip: request.headers.get("x-forwarded-for"),
      userAgent: request.headers.get("user-agent"),
    });

    return NextResponse.json({ data: { profile } });
  } catch (error) {
    const response = authzErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
