CREATE TABLE users (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  -- In version 1 the supervisor is also the admin.
  role text NOT NULL CHECK (role IN ('technician', 'supervisor'))
);

CREATE TABLE equipment (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tag text NOT NULL UNIQUE,
  type text NOT NULL,
  location text NOT NULL
);

CREATE TABLE documents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_name text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'ready', 'failed')),
  uploaded_by bigint REFERENCES users (id) -- null when loaded with ingest.py
);

CREATE TABLE work_orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  equipment_id bigint NOT NULL REFERENCES equipment (id),
  task text NOT NULL,
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected')),
  created_by bigint NOT NULL REFERENCES users (id),
  approved_by bigint REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  -- An approved work order always records who approved it and when.
  CONSTRAINT work_orders_approval_recorded
    CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

CREATE INDEX work_orders_equipment_id_idx ON work_orders (equipment_id);
