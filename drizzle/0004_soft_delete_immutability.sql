-- Soft-delete and history immutability rules.
-- Destinations, rules and execution history are never hard-deleted; they are
-- soft-deleted (deleted_at) and snapshots on split_allocations stay immutable.

CREATE OR REPLACE FUNCTION "public"."prevent_hard_delete_history"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '%.% rows are kept for history; soft-delete instead of hard delete',
    TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."prevent_soft_delete_resurrection"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION '%.% row is soft-deleted and immutable',
      TG_TABLE_SCHEMA, TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "wallets_no_hard_delete"
BEFORE DELETE ON "public"."wallets"
FOR EACH ROW EXECUTE FUNCTION "public"."prevent_hard_delete_history"();--> statement-breakpoint

CREATE TRIGGER "beneficiaries_no_hard_delete"
BEFORE DELETE ON "public"."beneficiaries"
FOR EACH ROW EXECUTE FUNCTION "public"."prevent_hard_delete_history"();--> statement-breakpoint

CREATE TRIGGER "split_rules_no_hard_delete"
BEFORE DELETE ON "public"."split_rules"
FOR EACH ROW EXECUTE FUNCTION "public"."prevent_hard_delete_history"();--> statement-breakpoint

CREATE TRIGGER "split_executions_no_hard_delete"
BEFORE DELETE ON "public"."split_executions"
FOR EACH ROW EXECUTE FUNCTION "public"."prevent_hard_delete_history"();--> statement-breakpoint

CREATE TRIGGER "split_allocations_no_hard_delete"
BEFORE DELETE ON "public"."split_allocations"
FOR EACH ROW EXECUTE FUNCTION "public"."prevent_hard_delete_history"();--> statement-breakpoint

CREATE TRIGGER "transfers_no_hard_delete"
BEFORE DELETE ON "public"."transfers"
FOR EACH ROW EXECUTE FUNCTION "public"."prevent_hard_delete_history"();--> statement-breakpoint

CREATE TRIGGER "wallets_soft_deleted_immutable"
BEFORE UPDATE ON "public"."wallets"
FOR EACH ROW EXECUTE FUNCTION "public"."prevent_soft_delete_resurrection"();--> statement-breakpoint

CREATE TRIGGER "beneficiaries_soft_deleted_immutable"
BEFORE UPDATE ON "public"."beneficiaries"
FOR EACH ROW EXECUTE FUNCTION "public"."prevent_soft_delete_resurrection"();--> statement-breakpoint

CREATE TRIGGER "split_rules_soft_deleted_immutable"
BEFORE UPDATE ON "public"."split_rules"
FOR EACH ROW EXECUTE FUNCTION "public"."prevent_soft_delete_resurrection"();--> statement-breakpoint

-- Rule/destination snapshot fields on an allocation cannot be rewritten after
-- creation; only execution outcome fields remain mutable.
CREATE OR REPLACE FUNCTION "public"."split_allocations_snapshot_immutable"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.execution_id IS DISTINCT FROM OLD.execution_id
    OR NEW.rule_id IS DISTINCT FROM OLD.rule_id
    OR NEW.idempotency_ref IS DISTINCT FROM OLD.idempotency_ref
    OR NEW.rule_name IS DISTINCT FROM OLD.rule_name
    OR NEW.destination_type IS DISTINCT FROM OLD.destination_type
    OR NEW.destination_id IS DISTINCT FROM OLD.destination_id
    OR NEW.destination_name IS DISTINCT FROM OLD.destination_name
    OR NEW.method IS DISTINCT FROM OLD.method
    OR NEW.value IS DISTINCT FROM OLD.value
    OR NEW.priority IS DISTINCT FROM OLD.priority
    OR NEW.requested_minor IS DISTINCT FROM OLD.requested_minor
    OR NEW.available_before_minor IS DISTINCT FROM OLD.available_before_minor
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'split_allocations rule/destination snapshots are immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "split_allocations_snapshot_immutable"
BEFORE UPDATE ON "public"."split_allocations"
FOR EACH ROW EXECUTE FUNCTION "public"."split_allocations_snapshot_immutable"();
