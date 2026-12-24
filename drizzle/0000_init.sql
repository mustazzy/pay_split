CREATE TYPE "public"."actor_type" AS ENUM('user', 'admin', 'system');--> statement-breakpoint
CREATE TYPE "public"."admin_run_status" AS ENUM('pending', 'confirmed', 'split_pending', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."allocation_status" AS ENUM('pending', 'processing', 'succeeded', 'failed', 'skipped', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."beneficiary_category" AS ENUM('family', 'personal', 'rent', 'utilities', 'education', 'bills', 'other');--> statement-breakpoint
CREATE TYPE "public"."destination_type" AS ENUM('wallet', 'beneficiary');--> statement-breakpoint
CREATE TYPE "public"."execution_status" AS ENUM('pending', 'processing', 'successful', 'partially_completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."execution_trigger" AS ENUM('automatic', 'manual', 'admin');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('pending', 'processing', 'succeeded', 'failed', 'dead');--> statement-breakpoint
CREATE TYPE "public"."kyc_id_type" AS ENUM('bvn', 'nin', 'international');--> statement-breakpoint
CREATE TYPE "public"."kyc_status" AS ENUM('not_started', 'in_progress', 'pending_review', 'action_required', 'approved', 'rejected', 'reverification_required');--> statement-breakpoint
CREATE TYPE "public"."ledger_account_type" AS ENUM('asset', 'liability', 'income', 'expense', 'equity');--> statement-breakpoint
CREATE TYPE "public"."ledger_direction" AS ENUM('debit', 'credit');--> statement-breakpoint
CREATE TYPE "public"."ledger_normal_balance" AS ENUM('debit', 'credit');--> statement-breakpoint
CREATE TYPE "public"."ledger_owner_type" AS ENUM('platform', 'user', 'wallet');--> statement-breakpoint
CREATE TYPE "public"."ledger_tx_status" AS ENUM('pending', 'processing', 'succeeded', 'failed', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."ledger_tx_type" AS ENUM('salary_received', 'wallet_allocation', 'beneficiary_transfer', 'wallet_to_salary', 'fee', 'reversal', 'refund');--> statement-breakpoint
CREATE TYPE "public"."liveness_status" AS ENUM('not_started', 'pending', 'passed', 'failed', 'action_required');--> statement-breakpoint
CREATE TYPE "public"."notification_status" AS ENUM('queued', 'sent', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."rule_method" AS ENUM('fixed', 'percentage');--> statement-breakpoint
CREATE TYPE "public"."rule_status" AS ENUM('draft', 'active', 'paused');--> statement-breakpoint
CREATE TYPE "public"."salary_account_status" AS ENUM('pending', 'active', 'failed', 'deallocated');--> statement-breakpoint
CREATE TYPE "public"."salary_payment_status" AS ENUM('pending', 'confirmed', 'failed', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."transfer_status" AS ENUM('initiated', 'pending', 'processing', 'succeeded', 'failed', 'reversed', 'uncertain');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('customer', 'admin');--> statement-breakpoint
CREATE TYPE "public"."wallet_category" AS ENUM('savings', 'emergency', 'rent', 'bills', 'education', 'travel', 'investment', 'other');--> statement-breakpoint
CREATE TYPE "public"."webhook_status" AS ENUM('received', 'queued', 'processing', 'processed', 'failed', 'ignored');--> statement-breakpoint
CREATE TABLE "admin_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" text NOT NULL,
	"user_id" text NOT NULL,
	"type" text DEFAULT 'salary_payin' NOT NULL,
	"amount_minor" bigint NOT NULL,
	"submitted_amount_minor" bigint,
	"confirmed_amount_minor" bigint,
	"currency" text DEFAULT 'NGN' NOT NULL,
	"provider_reference" text NOT NULL,
	"provider_transaction_id" text,
	"status" "admin_run_status" DEFAULT 'pending' NOT NULL,
	"salary_payment_id" uuid,
	"split_execution_id" uuid,
	"result" jsonb,
	"is_test" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_runs_provider_reference_unique" UNIQUE("provider_reference"),
	CONSTRAINT "admin_runs_amount_positive_check" CHECK ("admin_runs"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_type" "actor_type" NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"metadata" jsonb,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "beneficiaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"category" "beneficiary_category" NOT NULL,
	"bank_code" text NOT NULL,
	"bank_name" text NOT NULL,
	"account_number_masked" text NOT NULL,
	"account_number_encrypted" text NOT NULL,
	"account_name" text,
	"narration" text,
	"resolved_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"payload" jsonb,
	"status" "job_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "kyc_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"provider_reference" text,
	"id_type" "kyc_id_type" NOT NULL,
	"id_last4" text NOT NULL,
	"encrypted_identifier" text NOT NULL,
	"status" "kyc_status" DEFAULT 'not_started' NOT NULL,
	"liveness_status" "liveness_status" DEFAULT 'not_started' NOT NULL,
	"action_reason" text,
	"provider_payload" jsonb,
	"attempt_no" integer DEFAULT 1 NOT NULL,
	"submitted_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kyc_verifications_provider_reference_unique" UNIQUE("provider_reference"),
	CONSTRAINT "kyc_verifications_id_last4_check" CHECK (length("kyc_verifications"."id_last4") <= 4)
);
--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"type" "ledger_account_type" NOT NULL,
	"normal_balance" "ledger_normal_balance" NOT NULL,
	"owner_type" "ledger_owner_type" DEFAULT 'platform' NOT NULL,
	"owner_id" text,
	"currency" text DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_accounts_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"direction" "ledger_direction" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_amount_positive_check" CHECK ("ledger_entries"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "ledger_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"idempotency_key" text,
	"type" "ledger_tx_type" NOT NULL,
	"status" "ledger_tx_status" DEFAULT 'pending' NOT NULL,
	"user_id" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text DEFAULT 'NGN' NOT NULL,
	"description" text,
	"salary_payment_id" uuid,
	"split_execution_id" uuid,
	"split_allocation_id" uuid,
	"transfer_id" uuid,
	"reverses_transaction_id" uuid,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_at" timestamp with time zone,
	"reversed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "ledger_transactions_reference_unique" UNIQUE("reference"),
	CONSTRAINT "ledger_transactions_amount_check" CHECK ("ledger_transactions"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text,
	"event_key" text NOT NULL,
	"type" text NOT NULL,
	"channel" text DEFAULT 'email' NOT NULL,
	"recipient" text NOT NULL,
	"subject" text,
	"status" "notification_status" DEFAULT 'queued' NOT NULL,
	"provider_message_id" text,
	"error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_event_key_unique" UNIQUE("event_key")
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "salary_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"provider" text DEFAULT 'hepaid' NOT NULL,
	"provider_account_id" text,
	"provider_reference" text NOT NULL,
	"currency" text DEFAULT 'NGN' NOT NULL,
	"bank_code" text,
	"bank_name" text,
	"account_number" text,
	"account_name" text,
	"status" "salary_account_status" DEFAULT 'pending' NOT NULL,
	"failure_reason" text,
	"metadata" jsonb,
	"provisioned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salary_accounts_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "salary_accounts_provider_account_id_unique" UNIQUE("provider_account_id"),
	CONSTRAINT "salary_accounts_provider_reference_unique" UNIQUE("provider_reference")
);
--> statement-breakpoint
CREATE TABLE "salary_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"salary_account_id" uuid NOT NULL,
	"provider" text DEFAULT 'hepaid' NOT NULL,
	"provider_transaction_id" text NOT NULL,
	"provider_reference" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"fee_minor" bigint DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'NGN' NOT NULL,
	"status" "salary_payment_status" DEFAULT 'pending' NOT NULL,
	"sender" jsonb,
	"paid_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salary_payments_amount_positive_check" CHECK ("salary_payments"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "split_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"execution_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"idempotency_ref" text NOT NULL,
	"rule_name" text NOT NULL,
	"destination_type" "destination_type" NOT NULL,
	"destination_id" uuid NOT NULL,
	"destination_name" text NOT NULL,
	"method" "rule_method" NOT NULL,
	"value" bigint NOT NULL,
	"priority" smallint NOT NULL,
	"requested_minor" bigint NOT NULL,
	"available_before_minor" bigint NOT NULL,
	"allocated_minor" bigint DEFAULT 0 NOT NULL,
	"status" "allocation_status" DEFAULT 'pending' NOT NULL,
	"skip_reason" text,
	"reason" text,
	"ledger_transaction_id" uuid,
	"transfer_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "split_allocations_idempotency_ref_unique" UNIQUE("idempotency_ref"),
	CONSTRAINT "split_allocations_requested_check" CHECK ("split_allocations"."requested_minor" >= 0),
	CONSTRAINT "split_allocations_allocated_check" CHECK ("split_allocations"."allocated_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "split_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"salary_payment_id" uuid,
	"admin_run_id" uuid,
	"trigger" "execution_trigger" NOT NULL,
	"reference" text NOT NULL,
	"idempotency_key" text,
	"currency" text DEFAULT 'NGN' NOT NULL,
	"source_amount_minor" bigint NOT NULL,
	"allocated_wallet_minor" bigint DEFAULT 0 NOT NULL,
	"allocated_beneficiary_minor" bigint DEFAULT 0 NOT NULL,
	"skipped_minor" bigint DEFAULT 0 NOT NULL,
	"pending_minor" bigint DEFAULT 0 NOT NULL,
	"remainder_minor" bigint DEFAULT 0 NOT NULL,
	"status" "execution_status" DEFAULT 'pending' NOT NULL,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "split_executions_reference_unique" UNIQUE("reference"),
	CONSTRAINT "split_executions_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "split_executions_source_nonnegative_check" CHECK ("split_executions"."source_amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "split_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"destination_type" "destination_type" NOT NULL,
	"wallet_id" uuid,
	"beneficiary_id" uuid,
	"method" "rule_method" NOT NULL,
	"value" bigint NOT NULL,
	"priority" smallint NOT NULL,
	"status" "rule_status" DEFAULT 'draft' NOT NULL,
	"deleted_at" timestamp with time zone,
	"activated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "split_rules_priority_check" CHECK ("split_rules"."priority" between 1 and 10),
	CONSTRAINT "split_rules_value_check" CHECK (("split_rules"."method" = 'fixed' and "split_rules"."value" >= 1) or ("split_rules"."method" = 'percentage' and "split_rules"."value" between 1 and 10000)),
	CONSTRAINT "split_rules_destination_check" CHECK (("split_rules"."destination_type" = 'wallet' and "split_rules"."wallet_id" is not null and "split_rules"."beneficiary_id" is null) or ("split_rules"."destination_type" = 'beneficiary' and "split_rules"."beneficiary_id" is not null and "split_rules"."wallet_id" is null))
);
--> statement-breakpoint
CREATE TABLE "transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"allocation_id" uuid NOT NULL,
	"beneficiary_id" uuid NOT NULL,
	"provider" text DEFAULT 'hepaid' NOT NULL,
	"provider_transfer_id" text,
	"provider_reference" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"fee_minor" bigint DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'NGN' NOT NULL,
	"status" "transfer_status" DEFAULT 'initiated' NOT NULL,
	"failure_reason" text,
	"bank_code" text NOT NULL,
	"account_number_masked" text NOT NULL,
	"account_name" text,
	"attempt_count" integer DEFAULT 1 NOT NULL,
	"last_reconciled_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfers_allocation_id_unique" UNIQUE("allocation_id"),
	CONSTRAINT "transfers_provider_transfer_id_unique" UNIQUE("provider_transfer_id"),
	CONSTRAINT "transfers_provider_reference_unique" UNIQUE("provider_reference"),
	CONSTRAINT "transfers_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "transfers_amount_positive_check" CHECK ("transfers"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "user_profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"country_code" text,
	"phone" text,
	"phone_e164" text,
	"expected_salary_day" smallint,
	"kyc_status" "kyc_status" DEFAULT 'not_started' NOT NULL,
	"notify_salary_received" boolean DEFAULT true NOT NULL,
	"notify_split_summary" boolean DEFAULT true NOT NULL,
	"notify_receipts" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_profiles_expected_salary_day_check" CHECK ("user_profiles"."expected_salary_day" is null or ("user_profiles"."expected_salary_day" between 1 and 31))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"role" "user_role" DEFAULT 'customer' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"category" "wallet_category" NOT NULL,
	"target_amount_minor" bigint,
	"description" text,
	"currency" text DEFAULT 'NGN' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallets_target_positive_check" CHECK ("wallets"."target_amount_minor" is null or "wallets"."target_amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"headers" jsonb,
	"status" "webhook_status" DEFAULT 'received' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "admin_runs" ADD CONSTRAINT "admin_runs_admin_user_id_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_runs" ADD CONSTRAINT "admin_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_runs" ADD CONSTRAINT "admin_runs_salary_payment_id_salary_payments_id_fk" FOREIGN KEY ("salary_payment_id") REFERENCES "public"."salary_payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_accounts" ADD CONSTRAINT "auth_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beneficiaries" ADD CONSTRAINT "beneficiaries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kyc_verifications" ADD CONSTRAINT "kyc_verifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_ledger_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_ledger_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_salary_payment_id_salary_payments_id_fk" FOREIGN KEY ("salary_payment_id") REFERENCES "public"."salary_payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_split_execution_id_split_executions_id_fk" FOREIGN KEY ("split_execution_id") REFERENCES "public"."split_executions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_split_allocation_id_split_allocations_id_fk" FOREIGN KEY ("split_allocation_id") REFERENCES "public"."split_allocations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_transfer_id_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."transfers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_reverses_transaction_id_ledger_transactions_id_fk" FOREIGN KEY ("reverses_transaction_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_accounts" ADD CONSTRAINT "salary_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_salary_account_id_salary_accounts_id_fk" FOREIGN KEY ("salary_account_id") REFERENCES "public"."salary_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_allocations" ADD CONSTRAINT "split_allocations_execution_id_split_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."split_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_allocations" ADD CONSTRAINT "split_allocations_rule_id_split_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."split_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_executions" ADD CONSTRAINT "split_executions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_executions" ADD CONSTRAINT "split_executions_salary_payment_id_salary_payments_id_fk" FOREIGN KEY ("salary_payment_id") REFERENCES "public"."salary_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_executions" ADD CONSTRAINT "split_executions_admin_run_id_admin_runs_id_fk" FOREIGN KEY ("admin_run_id") REFERENCES "public"."admin_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_beneficiary_id_beneficiaries_id_fk" FOREIGN KEY ("beneficiary_id") REFERENCES "public"."beneficiaries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_allocation_id_split_allocations_id_fk" FOREIGN KEY ("allocation_id") REFERENCES "public"."split_allocations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_beneficiary_id_beneficiaries_id_fk" FOREIGN KEY ("beneficiary_id") REFERENCES "public"."beneficiaries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_runs_user_created_idx" ON "admin_runs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "admin_runs_admin_created_idx" ON "admin_runs" USING btree ("admin_user_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_created_idx" ON "audit_logs" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_accounts_provider_account_uidx" ON "auth_accounts" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "auth_accounts_user_id_idx" ON "auth_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "beneficiaries_user_active_idx" ON "beneficiaries" USING btree ("user_id") WHERE "beneficiaries"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "jobs_status_run_after_idx" ON "jobs" USING btree ("status","run_after");--> statement-breakpoint
CREATE INDEX "kyc_verifications_user_created_idx" ON "kyc_verifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "ledger_accounts_owner_idx" ON "ledger_accounts" USING btree ("owner_type","owner_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_account_idx" ON "ledger_entries" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_transaction_idx" ON "ledger_entries" USING btree ("transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_transactions_reverses_uidx" ON "ledger_transactions" USING btree ("reverses_transaction_id") WHERE "ledger_transactions"."reverses_transaction_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_transactions_type_idempotency_uidx" ON "ledger_transactions" USING btree ("type","idempotency_key") WHERE "ledger_transactions"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "ledger_transactions_user_created_idx" ON "ledger_transactions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "ledger_transactions_type_status_idx" ON "ledger_transactions" USING btree ("type","status");--> statement-breakpoint
CREATE INDEX "salary_accounts_status_idx" ON "salary_accounts" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "salary_payments_provider_tx_uidx" ON "salary_payments" USING btree ("provider","provider_transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "salary_payments_provider_ref_uidx" ON "salary_payments" USING btree ("provider","provider_reference");--> statement-breakpoint
CREATE INDEX "salary_payments_user_confirmed_idx" ON "salary_payments" USING btree ("user_id","confirmed_at");--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "split_allocations_execution_rule_uidx" ON "split_allocations" USING btree ("execution_id","rule_id");--> statement-breakpoint
CREATE INDEX "split_allocations_execution_idx" ON "split_allocations" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "split_allocations_destination_idx" ON "split_allocations" USING btree ("destination_type","destination_id");--> statement-breakpoint
CREATE UNIQUE INDEX "split_executions_salary_auto_uidx" ON "split_executions" USING btree ("salary_payment_id") WHERE "split_executions"."salary_payment_id" is not null and "split_executions"."trigger" in ('automatic','admin');--> statement-breakpoint
CREATE INDEX "split_executions_user_created_idx" ON "split_executions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "split_rules_one_rule_per_wallet_uidx" ON "split_rules" USING btree ("wallet_id") WHERE "split_rules"."wallet_id" is not null and "split_rules"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "split_rules_one_rule_per_beneficiary_uidx" ON "split_rules" USING btree ("beneficiary_id") WHERE "split_rules"."beneficiary_id" is not null and "split_rules"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "split_rules_user_priority_idx" ON "split_rules" USING btree ("user_id","priority","created_at") WHERE "split_rules"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "transfers_user_created_idx" ON "transfers" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "transfers_status_idx" ON "transfers" USING btree ("status");--> statement-breakpoint
CREATE INDEX "transfers_beneficiary_idx" ON "transfers" USING btree ("beneficiary_id");--> statement-breakpoint
CREATE INDEX "verifications_identifier_idx" ON "verifications" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "wallets_user_active_idx" ON "wallets" USING btree ("user_id") WHERE "wallets"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_events_provider_event_uidx" ON "webhook_events" USING btree ("provider","event_id");--> statement-breakpoint
CREATE INDEX "webhook_events_status_idx" ON "webhook_events" USING btree ("status");