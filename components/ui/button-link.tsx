import Link from "next/link";
import type { ComponentProps } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ButtonStyleProps = NonNullable<Parameters<typeof buttonVariants>[0]>;

function buttonLinkClassName({
  variant,
  size,
  className,
}: ButtonStyleProps = {}) {
  return cn(buttonVariants({ variant, size }), className);
}

export function ButtonLink({
  variant,
  size,
  className,
  ...props
}: ButtonStyleProps & Omit<ComponentProps<typeof Link>, "className">) {
  return (
    <Link
      className={buttonLinkClassName({ variant, size, className })}
      {...props}
    />
  );
}

export function ButtonAnchor({
  variant,
  size,
  className,
  ...props
}: ButtonStyleProps & Omit<ComponentProps<"a">, "className">) {
  return (
    <a
      className={buttonLinkClassName({ variant, size, className })}
      {...props}
    />
  );
}
