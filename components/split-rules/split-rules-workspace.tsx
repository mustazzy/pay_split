"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { History, Loader2, Split } from "lucide-react";
import { FormBanner } from "@/components/auth/form-controls";
import { RunNowCard } from "@/components/dashboard/run-now-card";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { requestApiJson } from "@/lib/api/client";
import type { DashboardRunNowView } from "@/lib/dashboard/view-types";
import type {
  SplitRuleDestinationOption,
  SplitRuleDetailView,
  SplitRuleView,
} from "@/lib/split-rules/view-types";
import type { RuleDestinationType } from "@/lib/split-rules/validation";
import { cn } from "@/lib/utils";
import { DeleteRuleDialog } from "./delete-rule-dialog";
import { EditRuleDialog } from "./edit-rule-dialog";
import { ReviewActivateRuleDialog } from "./review-rule-dialog";
import { SplitRuleBuilderForm } from "./split-rule-builder-form";
import { SplitRuleCard } from "./split-rule-card";

export type RuleStatusFilter = "all" | "active" | "paused" | "draft";

const TABS: ReadonlyArray<{ key: RuleStatusFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "paused", label: "Paused" },
  { key: "draft", label: "Draft" },
];

const EMPTY_COPY: Record<
  RuleStatusFilter,
  { title: string; description: string }
> = {
  all: {
    title: "No split rules yet",
    description:
      "Create a split rule to decide how each salary is shared between your wallets and beneficiaries.",
  },
  active: {
    title: "No active rules",
    description:
      "Draft rules need review and activation. Paused rules can be resumed at any time.",
  },
  paused: {
    title: "No paused rules",
    description:
      "Paused rules stay in your list and can be resumed when you are ready.",
  },
  draft: {
    title: "No draft rules",
    description:
      "Drafts let you prepare a rule before you review and activate it.",
  },
};

export function SplitRulesWorkspace({
  initialRules,
  destinations,
  runNowView,
  initialTab = "all",
  showBuilder = false,
  builderPrefill = null,
  initialEditRuleId = null,
  initialReviewRuleId = null,
}: {
  initialRules: SplitRuleView[];
  destinations: SplitRuleDestinationOption[];
  runNowView: DashboardRunNowView;
  initialTab?: RuleStatusFilter;
  showBuilder?: boolean;
  builderPrefill?: {
    type: RuleDestinationType;
    id: string;
  } | null;
  initialEditRuleId?: string | null;
  initialReviewRuleId?: string | null;
}) {
  const router = useRouter();
  const [rules, setRules] = useState(initialRules);
  const [syncedRules, setSyncedRules] = useState(initialRules);
  if (initialRules !== syncedRules) {
    setSyncedRules(initialRules);
    setRules(initialRules);
  }

  const [activeTab, setActiveTab] = useState<RuleStatusFilter>(initialTab);
  const [builderOpen, setBuilderOpen] = useState(showBuilder);
  const [editRuleId, setEditRuleId] = useState<string | null>(() =>
    initialEditRuleId &&
    initialRules.some((rule) => rule.id === initialEditRuleId)
      ? initialEditRuleId
      : null,
  );
  const [reviewRuleId, setReviewRuleId] = useState<string | null>(() =>
    initialReviewRuleId &&
    initialRules.some((rule) => rule.id === initialReviewRuleId)
      ? initialReviewRuleId
      : null,
  );
  const [deleteRuleId, setDeleteRuleId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<{
    ruleId: string;
    action: "pause" | "resume";
  } | null>(null);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cleanupQuery] = useState(() =>
    Boolean(
      initialEditRuleId ||
        initialReviewRuleId ||
        showBuilder ||
        builderPrefill,
    ),
  );

  const orderedRules = useMemo(
    () =>
      [...rules].sort(
        (left, right) =>
          left.priority - right.priority ||
          left.createdAt.localeCompare(right.createdAt) ||
          left.id.localeCompare(right.id),
      ),
    [rules],
  );

  const counts = useMemo(
    () => ({
      all: orderedRules.length,
      active: orderedRules.filter((rule) => rule.status === "active").length,
      paused: orderedRules.filter((rule) => rule.status === "paused").length,
      draft: orderedRules.filter((rule) => rule.status === "draft").length,
    }),
    [orderedRules],
  );

  const visibleRules =
    activeTab === "all"
      ? orderedRules
      : orderedRules.filter((rule) => rule.status === activeTab);

  const editRule = editRuleId
    ? (rules.find((rule) => rule.id === editRuleId) ?? null)
    : null;
  const reviewRule = reviewRuleId
    ? (rules.find((rule) => rule.id === reviewRuleId) ?? null)
    : null;
  const deleteRule = deleteRuleId
    ? (rules.find((rule) => rule.id === deleteRuleId) ?? null)
    : null;

  function replaceRule(updated: SplitRuleView) {
    setRules((current) =>
      current.map((rule) => (rule.id === updated.id ? updated : rule)),
    );
  }

  function clearQueryParam() {
    if (cleanupQuery) {
      router.replace("/split");
    }
  }

  function closeBuilder() {
    setBuilderOpen(false);
    clearQueryParam();
  }

  function openEdit(rule: SplitRuleView) {
    setActionError(null);
    setEditRuleId(rule.id);
  }

  function closeEdit() {
    setEditRuleId(null);
    clearQueryParam();
  }

  function openReview(rule: SplitRuleView) {
    setActionError(null);
    setReviewRuleId(rule.id);
  }

  function closeReview() {
    setReviewRuleId(null);
    clearQueryParam();
  }

  function handleRuleSaved(updated: SplitRuleDetailView) {
    replaceRule(updated);
    setEditRuleId(null);
    setActionError(null);
    setActionStatus("Rule updated.");
    clearQueryParam();
    router.refresh();
  }

  function handleRuleCreated(created: SplitRuleDetailView) {
    setRules((current) =>
      current.some((rule) => rule.id === created.id)
        ? current.map((rule) => (rule.id === created.id ? created : rule))
        : [...current, created],
    );
    setBuilderOpen(false);
    setReviewRuleId(created.id);
    setActionError(null);
    clearQueryParam();
    router.refresh();
  }

  function handleActivated(updated: SplitRuleDetailView) {
    replaceRule(updated);
    setReviewRuleId(null);
    setActionError(null);
    setActionStatus("Rule activated.");
    clearQueryParam();
    router.refresh();
  }

  function handleDeleted(ruleId: string) {
    setRules((current) => current.filter((rule) => rule.id !== ruleId));
    setDeleteRuleId(null);
    setActionError(null);
    setActionStatus("Rule deleted.");
    router.refresh();
  }

  async function toggleStatus(
    rule: SplitRuleView,
    action: "pause" | "resume",
  ) {
    if (busyAction) return;
    setBusyAction({ ruleId: rule.id, action });
    setActionStatus(null);
    setActionError(null);
    const response = await requestApiJson<{ rule?: SplitRuleDetailView }>(
      `/api/v1/split-rules/${rule.id}/${action}`,
      { method: "POST" },
    );

    if (!response.ok) {
      setBusyAction(null);
      setActionError(
        response.status === 401
          ? "Your session has expired. Sign in again to continue."
          : response.message,
      );
      return;
    }

    const updated = response.data.rule;
    if (!updated?.id) {
      setBusyAction(null);
      setActionError(
        "We got an unexpected response. Refresh the page and try again.",
      );
      return;
    }

    setBusyAction(null);
    replaceRule(updated);
    setActionStatus(action === "pause" ? "Rule paused." : "Rule resumed.");
    router.refresh();
  }

  function handleTabKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    if (
      event.key !== "ArrowRight" &&
      event.key !== "ArrowLeft" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }
    event.preventDefault();
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
    if (event.key === "ArrowLeft")
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = TABS.length - 1;
    const nextTab = TABS[nextIndex];
    setActiveTab(nextTab.key);
    const container = event.currentTarget.parentElement;
    container
      ?.querySelector<HTMLButtonElement>(`[data-tab="${nextTab.key}"]`)
      ?.focus();
  }

  const emptyCopy = EMPTY_COPY[activeTab];

  return (
    <>
      <div className="max-w-6xl">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Split</p>
            <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
              Split rules
            </h1>
            <p className="mt-3 max-w-xl text-[0.95rem] leading-relaxed text-muted-foreground">
              Decide how each confirmed salary is shared between your wallets
              and beneficiaries. Rules run in priority order and only active
              rules allocate funds.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink
              href="/split/history"
              variant="outline"
              className="h-12 rounded-xl px-5 text-[0.95rem]"
            >
              <History aria-hidden="true" />
              History
            </ButtonLink>
            {builderOpen ? (
              <Button
                type="button"
                variant="outline"
                onClick={closeBuilder}
                className="h-12 rounded-xl px-5 text-[0.95rem]"
              >
                Close builder
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => {
                  setActionStatus(null);
                  setActionError(null);
                  setBuilderOpen(true);
                }}
                className="h-12 rounded-xl px-5 text-[0.95rem] font-semibold"
              >
                New split rule
              </Button>
            )}
          </div>
        </header>

        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          {builderOpen ? (
            <section
              aria-labelledby="split-rule-builder-heading"
              className="rounded-[1.25rem] border border-border bg-card p-5 sm:p-6"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[0.75rem] font-medium text-muted-foreground">
                    New rule
                  </p>
                  <h2
                    id="split-rule-builder-heading"
                    className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
                  >
                    Create a split rule
                  </h2>
                  <p className="mt-1.5 max-w-lg text-[0.8125rem] leading-relaxed text-muted-foreground">
                    Save the rule as a draft, then review and confirm activation.
                    Nothing is allocated until you activate it.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={closeBuilder}
                  aria-label="Close rule builder"
                  className="size-11 shrink-0 rounded-xl p-0"
                >
                  <span aria-hidden="true" className="text-lg leading-none">
                    ×
                  </span>
                </Button>
              </div>
              <div className="mt-5">
                <SplitRuleBuilderForm
                  destinations={destinations}
                  initialDestination={builderPrefill}
                  onSaved={handleRuleCreated}
                  onCancel={closeBuilder}
                />
              </div>
            </section>
          ) : null}

          {actionStatus ? (
            <FormBanner variant="success">{actionStatus}</FormBanner>
          ) : null}
          {actionError ? (
            <FormBanner variant="error">{actionError}</FormBanner>
          ) : null}

          <div>
            <div
              role="tablist"
              aria-label="Filter split rules by status"
              className="flex flex-wrap gap-2 border-b border-border pb-3"
            >
              {TABS.map((tab, index) => {
                const selected = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    id={`split-rules-tab-${tab.key}`}
                    data-tab={tab.key}
                    aria-selected={selected}
                    aria-controls="split-rules-panel"
                    tabIndex={selected ? 0 : -1}
                    onClick={() => setActiveTab(tab.key)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                    className={cn(
                      "inline-flex min-h-11 items-center gap-2 rounded-xl px-3.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      selected
                        ? "bg-secondary text-secondary-foreground"
                        : "text-foreground/80 hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={cn(
                        "inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[0.7rem] tabular-nums",
                        selected
                          ? "bg-card text-secondary-foreground"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      {counts[tab.key]}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
              Rules run in priority order. Lower priority numbers allocate
              first.
            </p>

            <div
              role="tabpanel"
              id="split-rules-panel"
              aria-labelledby={`split-rules-tab-${activeTab}`}
              className="mt-4"
            >
              {visibleRules.length === 0 ? (
                <section
                  aria-labelledby="empty-split-rules-heading"
                  className="rounded-[1.25rem] border border-dashed border-border bg-card px-6 py-10 text-center"
                >
                  <span className="mx-auto inline-flex size-12 items-center justify-center rounded-xl bg-secondary text-primary">
                    <Split className="size-5" aria-hidden="true" />
                  </span>
                  <h3
                    id="empty-split-rules-heading"
                    className="mt-4 font-display text-xl font-semibold tracking-[-0.02em] text-foreground"
                  >
                    {emptyCopy.title}
                  </h3>
                  <p className="mx-auto mt-2 max-w-md text-[0.95rem] leading-relaxed text-muted-foreground">
                    {emptyCopy.description}
                  </p>
                  {activeTab === "all" || orderedRules.length === 0 ? (
                    <ButtonLink
                      href="/split/new"
                      className="mt-6 h-11 rounded-xl px-5 font-semibold"
                    >
                      Create your first split rule
                    </ButtonLink>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setActiveTab("all")}
                      className="mt-6 h-11 rounded-xl px-5"
                    >
                      Show all rules
                    </Button>
                  )}
                </section>
              ) : (
                <div className="flex flex-col gap-4">
                  {visibleRules.map((rule) => (
                    <SplitRuleCard
                      key={rule.id}
                      rule={rule}
                      busyAction={
                        busyAction?.ruleId === rule.id
                          ? busyAction.action
                          : null
                      }
                      onReview={openReview}
                      onEdit={openEdit}
                      onPause={(next) => void toggleStatus(next, "pause")}
                      onResume={(next) => void toggleStatus(next, "resume")}
                      onDelete={(next) => {
                        setActionError(null);
                        setDeleteRuleId(next.id);
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <aside className="flex min-w-0 flex-col gap-6">
          <RunNowCard initialView={runNowView} />
        </aside>
        </div>
      </div>

      {editRule ? (
        <EditRuleDialog
          rule={editRule}
          destinations={destinations}
          onClose={closeEdit}
          onSaved={handleRuleSaved}
        />
      ) : null}
      {reviewRule ? (
        <ReviewActivateRuleDialog
          rule={reviewRule}
          onClose={closeReview}
          onActivated={handleActivated}
        />
      ) : null}
      {deleteRule ? (
        <DeleteRuleDialog
          rule={deleteRule}
          onClose={() => setDeleteRuleId(null)}
          onDeleted={handleDeleted}
        />
      ) : null}
      {busyAction ? (
        <span className="sr-only" role="status">
          <Loader2 className="animate-spin" aria-hidden="true" />
          Updating rule…
        </span>
      ) : null}
    </>
  );
}
