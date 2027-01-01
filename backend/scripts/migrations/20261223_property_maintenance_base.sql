BEGIN;

DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION 'schema_migrations_missing';
  END IF;
  IF to_regclass('public.properties') IS NULL THEN
    RAISE EXCEPTION 'properties_table_missing';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS property_maintenance (
  id text PRIMARY KEY,
  property_id text REFERENCES properties(id) ON DELETE SET NULL,
  occurred_at date NOT NULL,
  worker_name text,
  details jsonb,
  notes text,
  created_by text,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_property_maintenance_pid ON property_maintenance(property_id);
CREATE INDEX IF NOT EXISTS idx_property_maintenance_date ON property_maintenance(occurred_at);

INSERT INTO schema_migrations(version)
VALUES ('20261223_property_maintenance_base')
ON CONFLICT (version) DO NOTHING;

COMMIT;
