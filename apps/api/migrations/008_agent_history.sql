-- The history also shows what the agent did for a technician, and the reasoning and sources
-- as they were. Records from before this migration keep null there.
ALTER TABLE work_order_events
  ADD COLUMN via_agent boolean NOT NULL DEFAULT false,
  ADD COLUMN rationale text,
  ADD COLUMN citations jsonb;
