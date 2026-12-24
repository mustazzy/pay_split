import { OnboardingShell } from "@/components/onboarding/onboarding-shell";

export default function OnboardingLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <OnboardingShell>{children}</OnboardingShell>;
}
