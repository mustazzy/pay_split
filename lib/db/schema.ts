import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const userRoleEnum = pgEnum("user_role", ["customer", "admin"]);
export const kycStatusEnum = pgEnum("kyc_status", [
  "not_started",
  "in_progress",
  "pending_review",
  "action_required",
  "approved",
  "rejected",
  "reverification_required",
]);
export const kycIdTypeEnum = pgEnum("kyc_id_type", ["bvn", "nin", "international"]);
export const livenessStatusEnum = pgEnum("liveness_status", [
  "not_started",
  "pending",
  "passed",
  "failed",
  "action_required",
]);
export const salaryAccountStatusEnum = pgEnum("salary_account_status", [
  "pending",
  "active",
  "failed",
  "deallocated",
]);
export const walletCategoryEnum = pgEnum("wallet_category", [
  "savings",
  "emergency",
  "rent",
  "bills",
  "education",
  "travel",
  "investment",
  "other",
]);
export const beneficiaryCategoryEnum = pgEnum("beneficiary_category", [
  "family",
  "personal",
  "rent",
  "utilities",
  "education",
  "bills",
  "other",
]);
export const destinationTypeEnum = pgEnum("destination_type", ["wallet", "beneficiary"]);
export const ruleMethodEnum = pgEnum("rule_method", ["fixed", "percentage"]);
export const ruleStatusEnum = pgEnum("rule_status", ["draft", "active", "paused"]);
export const salaryPaymentStatusEnum = pgEnum("salary_payment_status", [
  "pending",
  "confirmed",
  "failed",
  "reversed",
]);
export const executionTriggerEnum = pgEnum("execution_trigger", [
  "automatic",
  "manual",
  "admin",
]);
export const executionStatusEnum = pgEnum("execution_status", [
  "pending",
  "processing",
  "successful",
  "partially_completed",
  "failed",
]);
export const allocationStatusEnum = pgEnum("allocation_status", [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "skipped",
  "reversed",
]);
export const transferStatusEnum = pgEnum("transfer_status", [
  "initiated",
  "pending",
  "processing",
  "succeeded",
  "failed",
  "reversed",
  "uncertain",
]);
export const ledgerAccountTypeEnum = pgEnum("ledger_account_type", [
  "asset",
  "liability",
  "income",
  "expense",
  "equity",
]);
export const ledgerNormalBalanceEnum = pgEnum("ledger_normal_balance", ["debit", "credit"]);
export const ledgerOwnerTypeEnum = pgEnum("ledger_owner_type", ["platform", "user", "wallet"]);
export const ledgerTxTypeEnum = pgEnum("ledger_tx_type", [
  "salary_received",
  "wallet_allocation",
  "beneficiary_transfer",
  "wallet_to_salary",
  "fee",
  "reversal",
  "refund",
]);
export const ledgerTxStatusEnum = pgEnum("ledger_tx_status", [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "reversed",
]);
export const ledgerDirectionEnum = pgEnum("ledger_direction", ["debit", "credit"]);
export const webhookStatusEnum = pgEnum("webhook_status", [
  "received",
  "queued",
  "processing",
  "processed",
  "failed",
  "ignored",
]);
export const jobStatusEnum = pgEnum("job_status", [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "dead",
]);
export const notificationStatusEnum = pgEnum("notification_status", [
  "queued",
  "sent",
  "failed",
  "skipped",
]);
export const adminRunStatusEnum = pgEnum("admin_run_status", [
  "pending",
  "confirmed",
  "split_pending",
  "completed",
  "failed",
]);
export const actorTypeEnum = pgEnum("actor_type", ["user", "admin", "system"]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

// ---------------------------------------------------------------------------
// Auth (Better Auth compatible tables)
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  role: userRoleEnum("role").notNull().default("customer"),
  ...timestamps,
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("auth_accounts_provider_account_uidx").on(table.providerId, table.accountId),
    index("auth_accounts_user_id_idx").on(table.userId),
  ],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (table) => [index("verifications_identifier_idx").on(table.identifier)],
);

export const rateLimits = pgTable("rate_limits", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// ---------------------------------------------------------------------------
// Profile, KYC, salary account
// ---------------------------------------------------------------------------

export const userProfiles = pgTable(
  "user_profiles",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    countryCode: text("country_code"),
    phone: text("phone"),
    phoneE164: text("phone_e164"),
    expectedSalaryDay: smallint("expected_salary_day"),
    kycStatus: kycStatusEnum("kyc_status").notNull().default("not_started"),
    notifySalaryReceived: boolean("notify_salary_received").notNull().default(true),
    notifySplitSummary: boolean("notify_split_summary").notNull().default(true),
    notifyReceipts: boolean("notify_receipts").notNull().default(true),
    ...timestamps,
  },
  (table) => [
    check(
      "user_profiles_expected_salary_day_check",
      sql`${table.expectedSalaryDay} is null or (${table.expectedSalaryDay} between 1 and 31)`,
    ),
  ],
);

export const kycVerifications = pgTable(
  "kyc_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerReference: text("provider_reference").unique(),
    idType: kycIdTypeEnum("id_type").notNull(),
    idLast4: text("id_last4").notNull(),
    encryptedIdentifier: text("encrypted_identifier").notNull(),
    status: kycStatusEnum("status").notNull().default("not_started"),
    livenessStatus: livenessStatusEnum("liveness_status").notNull().default("not_started"),
    actionReason: text("action_reason"),
    providerPayload: jsonb("provider_payload").$type<Record<string, unknown>>(),
    attemptNo: integer("attempt_no").notNull().default(1),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    failureReason: text("failure_reason"),
    ...timestamps,
  },
  (table) => [
    index("kyc_verifications_user_created_idx").on(table.userId, table.createdAt),
    check("kyc_verifications_id_last4_check", sql`length(${table.idLast4}) <= 4`),
  ],
);

export const salaryAccounts = pgTable(
  "salary_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "restrict" }),
    provider: text("provider").notNull().default("hepaid"),
    providerAccountId: text("provider_account_id").unique(),
    providerReference: text("provider_reference").unique().notNull(),
    currency: text("currency").notNull().default("NGN"),
    bankCode: text("bank_code"),
    bankName: text("bank_name"),
    accountNumber: text("account_number"),
    accountName: text("account_name"),
    status: salaryAccountStatusEnum("status").notNull().default("pending"),
    failureReason: text("failure_reason"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    provisionedAt: timestamp("provisioned_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [index("salary_accounts_status_idx").on(table.status)],
);

// ---------------------------------------------------------------------------
// Destinations and rules
// ---------------------------------------------------------------------------

export const wallets = pgTable(
  "wallets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    category: walletCategoryEnum("category").notNull(),
    targetAmountMinor: bigint("target_amount_minor", { mode: "number" }),
    description: text("description"),
    currency: text("currency").notNull().default("NGN"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("wallets_user_active_idx")
      .on(table.userId)
      .where(sql`${table.deletedAt} is null`),
    check(
      "wallets_target_positive_check",
      sql`${table.targetAmountMinor} is null or ${table.targetAmountMinor} > 0`,
    ),
  ],
);

export const beneficiaries = pgTable(
  "beneficiaries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    category: beneficiaryCategoryEnum("category").notNull(),
    bankCode: text("bank_code").notNull(),
    bankName: text("bank_name").notNull(),
    accountNumberMasked: text("account_number_masked").notNull(),
    accountNumberEncrypted: text("account_number_encrypted").notNull(),
    accountName: text("account_name"),
    narration: text("narration"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("beneficiaries_user_active_idx")
      .on(table.userId)
      .where(sql`${table.deletedAt} is null`),
  ],
);

export const splitRules = pgTable(
  "split_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    destinationType: destinationTypeEnum("destination_type").notNull(),
    walletId: uuid("wallet_id").references(() => wallets.id, { onDelete: "restrict" }),
    beneficiaryId: uuid("beneficiary_id").references(() => beneficiaries.id, {
      onDelete: "restrict",
    }),
    method: ruleMethodEnum("method").notNull(),
    value: bigint("value", { mode: "number" }).notNull(),
    priority: smallint("priority").notNull(),
    status: ruleStatusEnum("status").notNull().default("draft"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("split_rules_one_rule_per_wallet_uidx")
      .on(table.walletId)
      .where(sql`${table.walletId} is not null and ${table.deletedAt} is null`),
    uniqueIndex("split_rules_one_rule_per_beneficiary_uidx")
      .on(table.beneficiaryId)
      .where(sql`${table.beneficiaryId} is not null and ${table.deletedAt} is null`),
    index("split_rules_user_priority_idx")
      .on(table.userId, table.priority, table.createdAt)
      .where(sql`${table.deletedAt} is null`),
    check("split_rules_priority_check", sql`${table.priority} between 1 and 10`),
    check(
      "split_rules_value_check",
      sql`(${table.method} = 'fixed' and ${table.value} >= 1) or (${table.method} = 'percentage' and ${table.value} between 1 and 10000)`,
    ),
    check(
      "split_rules_destination_check",
      sql`(${table.destinationType} = 'wallet' and ${table.walletId} is not null and ${table.beneficiaryId} is null) or (${table.destinationType} = 'beneficiary' and ${table.beneficiaryId} is not null and ${table.walletId} is null)`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Salary payments, admin runs, executions, allocations
// ---------------------------------------------------------------------------

export const salaryPayments = pgTable(
  "salary_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    salaryAccountId: uuid("salary_account_id")
      .notNull()
      .references(() => salaryAccounts.id, { onDelete: "restrict" }),
    provider: text("provider").notNull().default("hepaid"),
    providerTransactionId: text("provider_transaction_id").notNull(),
    providerReference: text("provider_reference").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    feeMinor: bigint("fee_minor", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull().default("NGN"),
    status: salaryPaymentStatusEnum("status").notNull().default("pending"),
    sender: jsonb("sender").$type<{
      accountName?: string | null;
      bankCode?: string | null;
      accountNumberMasked?: string | null;
    }>(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("salary_payments_provider_tx_uidx").on(
      table.provider,
      table.providerTransactionId,
    ),
    uniqueIndex("salary_payments_provider_ref_uidx").on(
      table.provider,
      table.providerReference,
    ),
    index("salary_payments_user_confirmed_idx").on(table.userId, table.confirmedAt),
    check("salary_payments_amount_positive_check", sql`${table.amountMinor} > 0`),
  ],
);

export const adminRuns = pgTable(
  "admin_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    adminUserId: text("admin_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    type: text("type").notNull().default("salary_payin"),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    submittedAmountMinor: bigint("submitted_amount_minor", { mode: "number" }),
    confirmedAmountMinor: bigint("confirmed_amount_minor", { mode: "number" }),
    currency: text("currency").notNull().default("NGN"),
    providerReference: text("provider_reference").notNull().unique(),
    providerTransactionId: text("provider_transaction_id"),
    status: adminRunStatusEnum("status").notNull().default("pending"),
    salaryPaymentId: uuid("salary_payment_id").references(() => salaryPayments.id, {
      onDelete: "set null",
    }),
    // FK to split_executions added in the custom migration to avoid a circular DDL dependency.
    splitExecutionId: uuid("split_execution_id"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    isTest: boolean("is_test").notNull().default(true),
    ...timestamps,
  },
  (table) => [
    index("admin_runs_user_created_idx").on(table.userId, table.createdAt),
    index("admin_runs_admin_created_idx").on(table.adminUserId, table.createdAt),
    check("admin_runs_amount_positive_check", sql`${table.amountMinor} > 0`),
  ],
);

export const splitExecutions = pgTable(
  "split_executions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    salaryPaymentId: uuid("salary_payment_id").references(() => salaryPayments.id, {
      onDelete: "restrict",
    }),
    adminRunId: uuid("admin_run_id").references(() => adminRuns.id, {
      onDelete: "set null",
    }),
    trigger: executionTriggerEnum("trigger").notNull(),
    reference: text("reference").notNull().unique(),
    idempotencyKey: text("idempotency_key").unique(),
    currency: text("currency").notNull().default("NGN"),
    sourceAmountMinor: bigint("source_amount_minor", { mode: "number" }).notNull(),
    allocatedWalletMinor: bigint("allocated_wallet_minor", { mode: "number" })
      .notNull()
      .default(0),
    allocatedBeneficiaryMinor: bigint("allocated_beneficiary_minor", { mode: "number" })
      .notNull()
      .default(0),
    skippedMinor: bigint("skipped_minor", { mode: "number" }).notNull().default(0),
    pendingMinor: bigint("pending_minor", { mode: "number" }).notNull().default(0),
    remainderMinor: bigint("remainder_minor", { mode: "number" }).notNull().default(0),
    status: executionStatusEnum("status").notNull().default("pending"),
    failureReason: text("failure_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("split_executions_salary_auto_uidx")
      .on(table.salaryPaymentId)
      .where(
        sql`${table.salaryPaymentId} is not null and ${table.trigger} in ('automatic','admin')`,
      ),
    index("split_executions_user_created_idx").on(table.userId, table.createdAt),
    check("split_executions_source_nonnegative_check", sql`${table.sourceAmountMinor} >= 0`),
  ],
);

export const splitAllocations = pgTable(
  "split_allocations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    executionId: uuid("execution_id")
      .notNull()
      .references(() => splitExecutions.id, { onDelete: "cascade" }),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => splitRules.id, { onDelete: "restrict" }),
    idempotencyRef: text("idempotency_ref").notNull().unique(),
    ruleName: text("rule_name").notNull(),
    destinationType: destinationTypeEnum("destination_type").notNull(),
    destinationId: uuid("destination_id").notNull(),
    destinationName: text("destination_name").notNull(),
    method: ruleMethodEnum("method").notNull(),
    value: bigint("value", { mode: "number" }).notNull(),
    priority: smallint("priority").notNull(),
    requestedMinor: bigint("requested_minor", { mode: "number" }).notNull(),
    availableBeforeMinor: bigint("available_before_minor", { mode: "number" }).notNull(),
    allocatedMinor: bigint("allocated_minor", { mode: "number" }).notNull().default(0),
    status: allocationStatusEnum("status").notNull().default("pending"),
    skipReason: text("skip_reason"),
    reason: text("reason"),
    // FKs to ledger_transactions / transfers are added in the custom migration
    // to avoid circular table dependencies in Drizzle.
    ledgerTransactionId: uuid("ledger_transaction_id"),
    transferId: uuid("transfer_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("split_allocations_execution_rule_uidx").on(table.executionId, table.ruleId),
    index("split_allocations_execution_idx").on(table.executionId),
    index("split_allocations_destination_idx").on(table.destinationType, table.destinationId),
    check("split_allocations_requested_check", sql`${table.requestedMinor} >= 0`),
    check("split_allocations_allocated_check", sql`${table.allocatedMinor} >= 0`),
  ],
);

export const transfers = pgTable(
  "transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    allocationId: uuid("allocation_id")
      .notNull()
      .unique()
      .references(() => splitAllocations.id, { onDelete: "restrict" }),
    beneficiaryId: uuid("beneficiary_id")
      .notNull()
      .references(() => beneficiaries.id, { onDelete: "restrict" }),
    provider: text("provider").notNull().default("hepaid"),
    providerTransferId: text("provider_transfer_id").unique(),
    providerReference: text("provider_reference").notNull().unique(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    feeMinor: bigint("fee_minor", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull().default("NGN"),
    status: transferStatusEnum("status").notNull().default("initiated"),
    failureReason: text("failure_reason"),
    bankCode: text("bank_code").notNull(),
    accountNumberMasked: text("account_number_masked").notNull(),
    accountName: text("account_name"),
    attemptCount: integer("attempt_count").notNull().default(1),
    lastReconciledAt: timestamp("last_reconciled_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("transfers_user_created_idx").on(table.userId, table.createdAt),
    index("transfers_status_idx").on(table.status),
    index("transfers_beneficiary_idx").on(table.beneficiaryId),
    check("transfers_amount_positive_check", sql`${table.amountMinor} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    type: ledgerAccountTypeEnum("type").notNull(),
    normalBalance: ledgerNormalBalanceEnum("normal_balance").notNull(),
    ownerType: ledgerOwnerTypeEnum("owner_type").notNull().default("platform"),
    ownerId: text("owner_id"),
    currency: text("currency").notNull().default("NGN"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ledger_accounts_owner_idx").on(table.ownerType, table.ownerId)],
);

export const ledgerTransactions = pgTable(
  "ledger_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference").notNull().unique(),
    idempotencyKey: text("idempotency_key"),
    type: ledgerTxTypeEnum("type").notNull(),
    status: ledgerTxStatusEnum("status").notNull().default("pending"),
    statusReason: text("status_reason"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("NGN"),
    description: text("description"),
    salaryPaymentId: uuid("salary_payment_id").references(() => salaryPayments.id, {
      onDelete: "set null",
    }),
    splitExecutionId: uuid("split_execution_id").references(() => splitExecutions.id, {
      onDelete: "set null",
    }),
    splitAllocationId: uuid("split_allocation_id").references(() => splitAllocations.id, {
      onDelete: "set null",
    }),
    transferId: uuid("transfer_id").references(() => transfers.id, {
      onDelete: "set null",
    }),
    reversesTransactionId: uuid("reverses_transaction_id").references(
      (): AnyPgColumn => ledgerTransactions.id,
      { onDelete: "restrict" },
    ),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("ledger_transactions_reverses_uidx")
      .on(table.reversesTransactionId)
      .where(sql`${table.reversesTransactionId} is not null`),
    uniqueIndex("ledger_transactions_type_idempotency_uidx")
      .on(table.type, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    index("ledger_transactions_user_created_idx").on(table.userId, table.createdAt),
    index("ledger_transactions_type_status_idx").on(table.type, table.status),
    check("ledger_transactions_amount_check", sql`${table.amountMinor} >= 0`),
  ],
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => ledgerTransactions.id, { onDelete: "restrict" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => ledgerAccounts.id, { onDelete: "restrict" }),
    direction: ledgerDirectionEnum("direction").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ledger_entries_account_idx").on(table.accountId),
    index("ledger_entries_transaction_idx").on(table.transactionId),
    check("ledger_entries_amount_positive_check", sql`${table.amountMinor} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Webhooks, jobs, notifications, audit
// ---------------------------------------------------------------------------

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    headers: jsonb("headers").$type<Record<string, string>>(),
    status: webhookStatusEnum("status").notNull().default("received"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("webhook_events_provider_event_uidx").on(table.provider, table.eventId),
    index("webhook_events_status_idx").on(table.status),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    status: jobStatusEnum("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("jobs_status_run_after_idx").on(table.status, table.runAfter)],
);

export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  eventKey: text("event_key").notNull().unique(),
  type: text("type").notNull(),
  channel: text("channel").notNull().default("email"),
  recipient: text("recipient").notNull(),
  subject: text("subject"),
  status: notificationStatusEnum("status").notNull().default("queued"),
  providerMessageId: text("provider_message_id"),
  error: text("error"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorType: actorTypeEnum("actor_type").notNull(),
    actorId: text("actor_id"),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("audit_logs_actor_created_idx").on(table.actorId, table.createdAt),
    index("audit_logs_entity_idx").on(table.entityType, table.entityId),
  ],
);
