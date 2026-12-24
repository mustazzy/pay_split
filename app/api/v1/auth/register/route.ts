import { APIError } from "better-auth/api";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { fieldErrors, registerSchema } from "@/lib/auth/validation";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Invalid request body." } },
      { status: 400 },
    );
  }

  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    const fields = fieldErrors(parsed.error);
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Please check the highlighted fields.",
          fields,
        },
      },
      { status: 400 },
    );
  }

  const { firstName, lastName, email, password } = parsed.data;
  try {
    await auth.api.signUpEmail({
      body: {
        email,
        password,
        name: `${firstName} ${lastName}`,
        firstName,
        lastName,
        callbackURL: "/verify-email?verified=1",
      },
      headers: request.headers,
    });
  } catch (error) {
    if (error instanceof APIError) {
      return NextResponse.json(
        {
          error: {
            code: error.body?.code ?? "SIGN_UP_FAILED",
            message: error.body?.message ?? error.message,
          },
        },
        { status: error.statusCode },
      );
    }
    throw error;
  }

  // Intentionally identical for new and existing emails (no account enumeration).
  return NextResponse.json(
    {
      data: {
        message:
          "If this email can be registered, we've sent a verification link. Check your inbox.",
      },
    },
    { status: 200 },
  );
}
