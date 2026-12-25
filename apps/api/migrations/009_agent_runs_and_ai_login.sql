-- The agent run that made a draft. Unique, so a repeated save finds the same draft again.
ALTER TABLE work_orders ADD COLUMN agent_run uuid UNIQUE;

-- The AI service's own database role: the manuals and the agent's saved state, nothing else.
-- It cannot read users or work orders. Roles belong to the whole server, so another database may
-- already have made it. It cannot log in until it gets a password: locally from db:seed.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'fieldops_ai') THEN
    CREATE ROLE fieldops_ai NOLOGIN;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL; -- made at the same moment from another database
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON documents, chunks, manual_extracts TO fieldops_ai;
GRANT USAGE ON SEQUENCE documents_id_seq, chunks_id_seq, manual_tables_id_seq TO fieldops_ai;

-- LangGraph makes its own tables here, to keep paused drafts across restarts.
CREATE SCHEMA agent AUTHORIZATION fieldops_ai;
