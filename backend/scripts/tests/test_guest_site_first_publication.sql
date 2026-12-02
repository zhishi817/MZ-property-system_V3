-- Run only against an empty disposable local PostgreSQL database.
\set ON_ERROR_STOP on
CREATE TABLE public.schema_migrations (version text PRIMARY KEY);
CREATE TABLE public.guest_site_property_displays (property_id text PRIMARY KEY, is_published boolean NOT NULL);
INSERT INTO public.guest_site_property_displays VALUES ('legacy-live', true), ('legacy-unknown', false);
\ir ../migrations/20261202_guest_site_first_publication.sql
INSERT INTO public.guest_site_property_displays(property_id, is_published) VALUES ('new-draft', false), ('first-insert', true);

DO $$
DECLARE first_stamp timestamptz;
BEGIN
  IF (SELECT first_published_at FROM public.guest_site_property_displays WHERE property_id='new-draft') IS NOT NULL THEN
    RAISE EXCEPTION 'draft set publication time early';
  END IF;
  IF (SELECT isfinite(first_published_at) FROM public.guest_site_property_displays WHERE property_id='first-insert') IS NOT TRUE THEN
    RAISE EXCEPTION 'direct insert on publish missed publication time';
  END IF;
  INSERT INTO public.guest_site_property_displays(property_id, is_published) VALUES ('new-draft', true)
  ON CONFLICT (property_id) DO UPDATE SET is_published=EXCLUDED.is_published;
  SELECT first_published_at INTO first_stamp FROM public.guest_site_property_displays WHERE property_id='new-draft';
  IF first_stamp IS NULL OR NOT isfinite(first_stamp) THEN RAISE EXCEPTION 'first publish missed time'; END IF;
  UPDATE public.guest_site_property_displays SET is_published=false WHERE property_id IN ('new-draft', 'legacy-live');
  UPDATE public.guest_site_property_displays SET is_published=true WHERE property_id IN ('new-draft', 'legacy-live', 'legacy-unknown');
  IF (SELECT first_published_at FROM public.guest_site_property_displays WHERE property_id='new-draft') IS DISTINCT FROM first_stamp THEN
    RAISE EXCEPTION 'republish changed first-time stamp';
  END IF;
  IF EXISTS (SELECT 1 FROM public.guest_site_property_displays WHERE property_id LIKE 'legacy-%' AND first_published_at IS DISTINCT FROM '-infinity'::timestamptz) THEN
    RAISE EXCEPTION 'known or unknown legacy history was incorrectly marked as new';
  END IF;
END $$;

\ir ../migrations/20261202_guest_site_first_publication.sql
INSERT INTO public.guest_site_property_displays(property_id, is_published) VALUES ('rerun-draft', false);
DO $$
BEGIN
  IF (SELECT first_published_at FROM public.guest_site_property_displays WHERE property_id='rerun-draft') IS NOT NULL THEN
    RAISE EXCEPTION 'rerun changed draft behavior';
  END IF;
END $$;
