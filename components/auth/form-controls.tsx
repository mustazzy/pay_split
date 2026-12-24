"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Loader2,
} from "lucide-react";
import { Check, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PASSWORD_REQUIREMENTS } from "@/lib/auth/validation";
import { cn } from "@/lib/utils";

export const inputClass =
  "h-12 w-full rounded-xl border border-input bg-card px-3.5 text-base text-foreground shadow-[inset_0_1px_0_rgba(15,50,74,0.04)] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20 aria-invalid:border-destructive aria-invalid:ring-destructive/15 md:text-[0.95rem] dark:bg-card";

export function FormField({
  id,
  label,
  error,
  hint,
  action,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <Label
          htmlFor={id}
          className="text-[0.8125rem] font-medium text-foreground"
        >
          {label}
        </Label>
        {action}
      </div>
      <div>{children}</div>
      {error ? (
        <p id={`${id}-error`} className="text-[0.8125rem] text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-[0.8125rem] text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({
  id,
  label,
  error,
  hint,
  action,
  className,
  ...props
}: React.ComponentProps<typeof Input> & {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  return (
    <FormField id={id} label={label} error={error} hint={hint} action={action}>
      <Input
        id={id}
        className={cn(inputClass, className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        {...props}
      />
    </FormField>
  );
}

export function PasswordField({
  id,
  label,
  error,
  hint,
  action,
  className,
  ...props
}: React.ComponentProps<typeof Input> & {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <FormField id={id} label={label} error={error} hint={hint} action={action}>
      <div className="relative">
        <Input
          id={id}
          type={visible ? "text" : "password"}
          className={cn(inputClass, "pr-12", className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            error ? `${id}-error` : hint ? `${id}-hint` : undefined
          }
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="absolute top-1/2 right-2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {visible ? (
            <EyeOff className="size-[1.1rem]" aria-hidden="true" />
          ) : (
            <Eye className="size-[1.1rem]" aria-hidden="true" />
          )}
        </button>
      </div>
    </FormField>
  );
}

export function PasswordRules({
  password,
  confirmPassword,
}: {
  password: string;
  confirmPassword?: string;
}) {
  const checks = [
    { label: PASSWORD_REQUIREMENTS[0], met: password.length >= 8 },
    { label: PASSWORD_REQUIREMENTS[1], met: password.length <= 128 },
  ];
  return (
    <div className="rounded-xl border border-border/80 bg-secondary/45 px-3.5 py-3">
      <p className="text-[0.8125rem] font-medium text-foreground">
        Password must have
      </p>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
        {checks.map((check) => (
          <li
            key={check.label}
            className={cn(
              "flex items-center gap-1.5 text-[0.8125rem]",
              check.met ? "text-success" : "text-muted-foreground",
            )}
          >
            {check.met ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : (
              <Circle className="size-3.5" aria-hidden="true" />
            )}
            <span>{check.label}</span>
          </li>
        ))}
      </ul>
      {confirmPassword !== undefined && confirmPassword.length > 0 ? (
        <p
          className={cn(
            "mt-2 flex items-center gap-1.5 text-[0.8125rem]",
            password === confirmPassword
              ? "text-success"
              : "text-destructive",
          )}
        >
          {password === confirmPassword ? (
            <Check className="size-3.5" aria-hidden="true" />
          ) : (
            <AlertCircle className="size-3.5" aria-hidden="true" />
          )}
          {password === confirmPassword
            ? "Passwords match"
            : "Passwords do not match yet"}
        </p>
      ) : null}
    </div>
  );
}

export function FormBanner({
  variant,
  children,
  action,
}: {
  variant: "error" | "success" | "info";
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  const Icon =
    variant === "error"
      ? AlertCircle
      : variant === "success"
        ? CheckCircle2
        : Info;
  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm leading-relaxed",
        variant === "error" &&
          "border-destructive/20 bg-destructive/[0.06] text-destructive",
        variant === "success" &&
          "border-success/20 bg-success-muted text-success",
        variant === "info" &&
          "border-border bg-secondary/60 text-foreground/80",
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div>{children}</div>
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  );
}

export function SubmitButton({
  pending,
  pendingLabel,
  children,
  className,
  ...props
}: React.ComponentProps<typeof Button> & {
  pending?: boolean;
  pendingLabel?: string;
}) {
  return (
    <Button
      type="submit"
      disabled={pending || props.disabled}
      className={cn(
        "h-12 w-full rounded-xl text-[0.95rem] font-semibold",
        className,
      )}
      {...props}
    >
      {pending ? (
        <>
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {pendingLabel ?? "Please wait…"}
        </>
      ) : (
        children
      )}
    </Button>
  );
}

export function AuthHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
}) {
  return (
    <div className="mb-7">
      {eyebrow ? (
        <p className="mb-2 text-[0.8125rem] font-medium text-muted-foreground">
          {eyebrow}
        </p>
      ) : null}
      <h1 className="font-display text-[2.1rem] leading-[1.08] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.35rem]">
        {title}
      </h1>
      {description ? (
        <p className="mt-2.5 text-[0.975rem] leading-relaxed text-muted-foreground">
          {description}
        </p>
      ) : null}
    </div>
  );
}

export function AuthFooter({
  prompt,
  linkLabel,
  href,
}: {
  prompt: string;
  linkLabel: string;
  href: string;
}) {
  return (
    <p className="mt-7 text-center text-sm text-muted-foreground">
      {prompt}{" "}
      <Link
        href={href}
        className="font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {linkLabel}
      </Link>
    </p>
  );
}
