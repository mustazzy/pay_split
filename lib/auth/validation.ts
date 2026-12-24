import { z } from "zod";

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_REQUIREMENTS = [
  `At least ${PASSWORD_MIN_LENGTH} characters`,
  `No more than ${PASSWORD_MAX_LENGTH} characters`,
] as const;

const emailField = z
  .string({ error: "Email is required" })
  .trim()
  .min(1, "Email is required")
  .toLowerCase()
  .pipe(z.email("Enter a valid email address"))
  .pipe(z.string().max(254, "Email is too long"));

const newPasswordField = z
  .string({ error: "Password is required" })
  .min(1, "Password is required")
  .pipe(
    z
      .string()
      .min(
        PASSWORD_MIN_LENGTH,
        `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
      )
      .max(PASSWORD_MAX_LENGTH, "Password is too long"),
  );

export const registerSchema = z
  .object({
    firstName: z
      .string({ error: "First name is required" })
      .trim()
      .min(1, "First name is required")
      .max(100, "First name is too long"),
    lastName: z
      .string({ error: "Last name is required" })
      .trim()
      .min(1, "Last name is required")
      .max(100, "Last name is too long"),
    email: emailField,
    password: newPasswordField,
    confirmPassword: z
      .string({ error: "Confirm your password" })
      .min(1, "Confirm your password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const signInSchema = z.object({
  email: z
    .string({ error: "Email is required" })
    .trim()
    .toLowerCase()
    .min(1, "Email is required")
    .pipe(z.email("Enter a valid email address")),
  password: z
    .string({ error: "Password is required" })
    .min(1, "Password is required"),
});

export const forgotPasswordSchema = z.object({
  email: z
    .string({ error: "Email is required" })
    .trim()
    .toLowerCase()
    .min(1, "Email is required")
    .pipe(z.email("Enter a valid email address")),
});

export const resetPasswordSchema = z
  .object({
    newPassword: newPasswordField,
    confirmPassword: z
      .string({ error: "Confirm your password" })
      .min(1, "Confirm your password"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

const currentPasswordField = z
  .string({ error: "Current password is required" })
  .min(1, "Current password is required")
  .max(PASSWORD_MAX_LENGTH, "Password is too long");

const confirmedNewPasswordField = z
  .string({ error: "New password is required" })
  .min(1, "New password is required")
  .pipe(
    z
      .string()
      .min(
        PASSWORD_MIN_LENGTH,
        `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
      )
      .max(PASSWORD_MAX_LENGTH, "Password is too long"),
  );

export const changePasswordSchema = z
  .object({
    currentPassword: currentPasswordField,
    newPassword: confirmedNewPasswordField,
    confirmPassword: z
      .string({ error: "Confirm your new password" })
      .min(1, "Confirm your new password"),
    revokeOtherSessions: z.boolean().optional().default(true),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export type RegisterInput = z.infer<typeof registerSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/**
 * Allow only same-origin relative paths as post-sign-in destinations.
 * Rejects absolute URLs, protocol-relative URLs, backslashes, control
 * characters and API routes.
 */
export function sanitizeNextPath(
  raw: unknown,
  fallback = "/dashboard",
): string {
  if (typeof raw !== "string") return fallback;
  const value = raw.trim();
  if (!value || value.length > 512) return fallback;
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  if (value.includes("\\")) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  try {
    const url = new URL(value, "http://paysplit.local");
    if (url.origin !== "http://paysplit.local") return fallback;
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return fallback;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

export function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

export interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    fields?: Record<string, string>;
  };
  code?: string;
  message?: string;
}

/** Reads the error shape from either our API or Better Auth's direct endpoints. */
export function readApiError(body: unknown): {
  code?: string;
  message?: string;
  fields?: Record<string, string>;
} {
  if (!body || typeof body !== "object") return {};
  const payload = body as ApiErrorPayload;
  if (payload.error) {
    return {
      code: payload.error.code,
      message: payload.error.message,
      fields: payload.error.fields,
    };
  }
  return {
    code: typeof payload.code === "string" ? payload.code : undefined,
    message: typeof payload.message === "string" ? payload.message : undefined,
  };
}
