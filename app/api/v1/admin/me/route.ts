import { NextResponse } from "next/server";
import { AuthzError, requireAdmin } from "@/lib/auth/guards";

export async function GET(request: Request) {
  try {
    const session = await requireAdmin(request);
    return NextResponse.json({
      data: {
        user: {
          id: session.user.id,
          email: session.user.email,
          firstName: session.user.firstName,
          lastName: session.user.lastName,
          role: session.user.role,
        },
      },
    });
  } catch (error) {
    if (error instanceof AuthzError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    throw error;
  }
}
