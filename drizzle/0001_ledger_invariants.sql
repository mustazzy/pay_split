-- Circular foreign keys that Drizzle cannot declare inline.
ALTER TABLE "admin_runs"
  ADD CONSTRAINT "admin_runs_split_execution_id_fk"
  FOREIGN KEY ("split_execution_id") REFERENCES "public"."split_executions"("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;--> statement-breakpoint

ALTER TABLE "split_allocations"
  ADD CONSTRAINT "split_allocations_ledger_transaction_id_fk"
  FOREIGN KEY ("ledger_transaction_id") REFERENCES "public"."ledger_transactions"("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;--> statement-breakpoint

ALTER TABLE "split_allocations"
  ADD CONSTRAINT "split_allocations_transfer_id_fk"
  FOREIGN KEY ("transfer_id") REFERENCES "public"."transfers"("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;--> statement-breakpoint

-- Ledger invariant: every ledger transaction has at least two entries and
-- total debits equal total credits. Checked at COMMIT time (deferred) so the
-- posting service can insert the transaction and its entries in one DB
-- transaction. All amounts are integer minor units (bigint), summed as numeric.
CREATE OR REPLACE FUNCTION "public"."ledger_assert_balanced"(p_transaction_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_entry_count integer;
  v_debit_total numeric;
  v_credit_total numeric;
BEGIN
  SELECT
    COUNT(*),
    COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_minor ELSE 0 END), 0)
  INTO v_entry_count, v_debit_total, v_credit_total
  FROM "public"."ledger_entries"
  WHERE transaction_id = p_transaction_id;

  IF v_entry_count < 2 THEN
    RAISE EXCEPTION 'ledger transaction % must have at least 2 entries (has %)', p_transaction_id, v_entry_count
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_debit_total <> v_credit_total THEN
    RAISE EXCEPTION 'ledger transaction % is unbalanced: debits=% credits=%', p_transaction_id, v_debit_total, v_credit_total
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."ledger_entries_check_balance"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM "public"."ledger_assert_balanced"(OLD.transaction_id);
  ELSE
    PERFORM "public"."ledger_assert_balanced"(NEW.transaction_id);
    IF TG_OP = 'UPDATE' AND OLD.transaction_id IS DISTINCT FROM NEW.transaction_id THEN
      PERFORM "public"."ledger_assert_balanced"(OLD.transaction_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "ledger_entries_balance_check"
AFTER INSERT OR UPDATE OR DELETE ON "public"."ledger_entries"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "public"."ledger_entries_check_balance"();--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."ledger_transactions_check_entries"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM "public"."ledger_assert_balanced"(NEW.id);
  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE CONSTRAINT TRIGGER "ledger_transactions_balance_check"
AFTER INSERT ON "public"."ledger_transactions"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "public"."ledger_transactions_check_entries"();--> statement-breakpoint

-- Entries are immutable. Correct a posted mistake with a reversal transaction.
CREATE OR REPLACE FUNCTION "public"."ledger_entries_immutable"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries are immutable; post a reversal transaction instead'
    USING ERRCODE = 'check_violation';
END;
$$;--> statement-breakpoint

CREATE TRIGGER "ledger_entries_no_update_delete"
BEFORE UPDATE OR DELETE ON "public"."ledger_entries"
FOR EACH ROW EXECUTE FUNCTION "public"."ledger_entries_immutable"();
