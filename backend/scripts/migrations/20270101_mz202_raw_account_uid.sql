BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, public;

-- No assignment of legacy mail to a new owner. Preserve global Message-ID identity.
ALTER TABLE public.email_orders_raw ADD COLUMN IF NOT EXISTS account text;
CREATE UNIQUE INDEX IF NOT EXISTS email_orders_raw_source_account_uid_key
  ON public.email_orders_raw (source, account, uid);
CREATE UNIQUE INDEX IF NOT EXISTS email_orders_raw_unowned_uid_key
  ON public.email_orders_raw (source, uid) WHERE account IS NULL;

-- A fresh schema has a table constraint. Older installations also have standalone
-- unique indexes. Only replace verified, plain, two-column source/uid keys.
DO $$
DECLARE
  old_key record;
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_index i WHERE indrelid='public.email_orders_raw'::regclass
    AND indexrelid='public.email_orders_raw_source_account_uid_key'::regclass
    AND indisunique AND indisvalid AND indpred IS NULL AND indnatts=3
    AND pg_get_indexdef(indexrelid,1,true)='source'
    AND pg_get_indexdef(indexrelid,2,true)='account'
    AND pg_get_indexdef(indexrelid,3,true)='uid'
  ) THEN RAISE EXCEPTION 'raw_account_uid_index_invalid'; END IF;
  FOR old_key IN
    SELECT c.relname, con.conname
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
    LEFT JOIN pg_constraint con ON con.conindid=i.indexrelid AND con.contype='u'
    WHERE i.indrelid='public.email_orders_raw'::regclass
      AND i.indisunique AND NOT i.indisprimary AND i.indpred IS NULL AND i.indnatts=2
      AND pg_get_indexdef(i.indexrelid,1,true)='source'
      AND pg_get_indexdef(i.indexrelid,2,true)='uid'
  LOOP
    IF old_key.relname NOT IN ('email_orders_raw_source_uid_key','uq_email_orders_raw_source_uid','email_orders_raw_uq_source_uid')
      THEN RAISE EXCEPTION 'unexpected_raw_uid_index'; END IF;
    IF old_key.conname IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.email_orders_raw DROP CONSTRAINT %I', old_key.conname);
    ELSE
      EXECUTE format('DROP INDEX public.%I', old_key.relname);
    END IF;
  END LOOP;
END $$;
INSERT INTO public.schema_migrations(version) VALUES ('20270101_mz202_raw_account_uid')
ON CONFLICT (version) DO NOTHING;
COMMIT;
