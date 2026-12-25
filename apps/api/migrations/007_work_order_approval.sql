-- Work-order states, versions and history. NestJS checks the same rules first and gives
-- readable errors; these triggers still hold if some other code writes to the tables.
ALTER TABLE work_orders
  ADD COLUMN rationale text NOT NULL DEFAULT '', -- why the work is suggested
  ADD COLUMN citations jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(citations) = 'array'),
  ADD COLUMN version int NOT NULL DEFAULT 1; -- raised by every change, so nobody approves an unseen edit

CREATE FUNCTION check_work_order_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'A new work order must be a draft.';
    END IF;
    NEW.version := 1;
    RETURN NEW;
  END IF;

  IF OLD.status = 'approved' THEN
    RAISE EXCEPTION 'An approved work order cannot be changed.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'The creator of a work order cannot be changed.';
  END IF;
  IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (
    ('draft', 'pending_approval'), ('rejected', 'pending_approval'),
    ('pending_approval', 'approved'), ('pending_approval', 'rejected')
  ) THEN
    RAISE EXCEPTION 'A work order cannot go from % to %.', OLD.status, NEW.status;
  END IF;
  IF NEW.status = 'approved' THEN
    IF NEW.approved_by = NEW.created_by THEN
      RAISE EXCEPTION 'Nobody can approve their own work order.';
    END IF;
    -- Without an approver, the work_orders_approval_recorded constraint refuses the row.
    IF NEW.approved_by IS NOT NULL
      AND NOT EXISTS (SELECT FROM users WHERE id = NEW.approved_by AND role = 'supervisor') THEN
      RAISE EXCEPTION 'Only a supervisor can approve a work order.';
    END IF;
  END IF;

  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER work_orders_check_change BEFORE INSERT OR UPDATE OR DELETE ON work_orders
  FOR EACH ROW EXECUTE FUNCTION check_work_order_change();

-- Who did what and when, with the content as it was at that moment.
CREATE TABLE work_order_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  work_order_id bigint NOT NULL REFERENCES work_orders (id),
  version int NOT NULL, -- the version this event produced
  action text NOT NULL CHECK (action IN ('created', 'edited', 'submitted', 'approved', 'rejected')),
  actor_id bigint NOT NULL REFERENCES users (id),
  actor_role text NOT NULL, -- at that time; roles can change
  reason text,
  equipment_tag text NOT NULL,
  task text NOT NULL,
  priority text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (work_order_id, version),
  CONSTRAINT work_order_events_rejection_reason CHECK (action <> 'rejected' OR coalesce(reason, '') ~ '\S')
);

CREATE FUNCTION refuse_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The work-order history can only be added to.';
END $$;

CREATE TRIGGER work_order_events_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON work_order_events
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_history_change();
