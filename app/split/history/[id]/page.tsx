import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell/app-shell";
import { SplitHistoryDetailPanel } from "@/components/split-history/split-history-detail";
import { SplitHistoryLoading } from "@/components/split-history/split-history-loading";
import { SplitHistoryNotFound } from "@/components/split-history/split-history-not-found";
import { auth } from "@/lib/auth";
import { getAppShellUser } from "@/lib/auth/shell";
import { SplitExecutionError } from "@/lib/splits/errors";
import { getSplitExecutionDetail } from "@/lib/splits/history";
import type { SplitExecutionDetailView } from "@/lib/splits/view-types";

export const instant = false;

export const metadata: Metadata = {
  title: "Split execution",
};

export async function SplitHistoryDetailContent({
  executionId,
}: {
  executionId: string;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect(
      `/sign-in?next=${encodeURIComponent(`/split/history/${executionId}`)}`,
    );
  }

  const user = getAppShellUser(session);
  let execution: SplitExecutionDetailView;
  try {
    execution = await getSplitExecutionDetail(session.user.id, executionId);
  } catch (error) {
    if (
      error instanceof SplitExecutionError &&
      (error.code === "EXECUTION_NOT_FOUND" || error.status === 400)
    ) {
      return (
        <AppShell activeHref="/split/history" user={user}>
          <SplitHistoryNotFound />
        </AppShell>
      );
    }
    throw error;
  }

  return (
    <AppShell activeHref="/split/history" user={user}>
      <SplitHistoryDetailPanel execution={execution} />
    </AppShell>
  );
}

export default async function SplitHistoryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense fallback={<SplitHistoryLoading variant="detail" />}>
      <SplitHistoryDetailContent executionId={id} />
    </Suspense>
  );
}
