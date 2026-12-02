BEGIN;

SET LOCAL search_path TO public, pg_catalog;

-- Old display rows have no complete publish history. Mark that historical
-- uncertainty without using a recent time or making an old listing look new.
ALTER TABLE public.guest_site_property_displays
  ADD COLUMN IF NOT EXISTS first_published_at timestamptz DEFAULT '-infinity'::timestamptz;
ALTER TABLE public.guest_site_property_displays
  ALTER COLUMN first_published_at DROP DEFAULT;

CREATE OR REPLACE FUNCTION public.guest_site_record_first_publication()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.first_published_at := OLD.first_published_at;
    IF NEW.is_published AND NOT OLD.is_published AND OLD.first_published_at IS NULL THEN
      NEW.first_published_at := clock_timestamp();
    END IF;
  ELSIF NEW.is_published THEN
    NEW.first_published_at := clock_timestamp();
  ELSE
    NEW.first_published_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guest_site_first_publication ON public.guest_site_property_displays;
CREATE TRIGGER guest_site_first_publication
  BEFORE INSERT OR UPDATE OF is_published, first_published_at ON public.guest_site_property_displays
  FOR EACH ROW EXECUTE FUNCTION public.guest_site_record_first_publication();

INSERT INTO schema_migrations (version)
VALUES ('20261202_guest_site_first_publication')
ON CONFLICT (version) DO NOTHING;

COMMIT;
