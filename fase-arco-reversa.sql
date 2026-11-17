-- =============================================================================
-- SOLICITUDES ARCO — REVERSA de fase-arco-migracion.sql
-- =============================================================================
-- ESTADO: ARCHIVO PARA REVISIÓN. NO ejecutado en ninguna base.
-- ⚠️ ESTO BORRA las tablas arco_* y TODAS las solicitudes ARCO que contengan. Si ya hay solicitudes reales:
--    1) expórtalas antes (Table Editor → arco_requests y arco_request_events → Export CSV),
--    2) y para confirmar el borrado ejecuta ANTES, en la misma ejecución:   SET LOCAL arco.confirm_drop = 'yes';
-- Sin esa confirmación el script se detiene si arco_requests tiene filas.
-- No toca ningún objeto que no sea arco_*.
-- =============================================================================

DO $$
DECLARE n bigint := 0;
BEGIN
  IF to_regclass('public.arco_requests') IS NOT NULL THEN EXECUTE 'SELECT count(*) FROM public.arco_requests' INTO n; END IF;
  IF n > 0 AND coalesce(current_setting('arco.confirm_drop', true), '') <> 'yes' THEN
    RAISE EXCEPTION 'arco_requests tiene % fila(s). Expórtalas y ejecuta SET LOCAL arco.confirm_drop = ''yes''; en esta misma ejecución para confirmar.', n;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_arco_notify_new ON public.arco_requests;

DROP FUNCTION IF EXISTS public.arco_badge();
DROP FUNCTION IF EXISTS public.arco_set_default_assignee(uuid);
DROP FUNCTION IF EXISTS public.arco_get_settings();
DROP FUNCTION IF EXISTS public.arco_assignable_users();
DROP FUNCTION IF EXISTS public.arco_anonymize(uuid);
DROP FUNCTION IF EXISTS public.arco_extend(uuid, text);
DROP FUNCTION IF EXISTS public.arco_set_identity(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.arco_assign(uuid, uuid);
DROP FUNCTION IF EXISTS public.arco_add_note(uuid, text);
DROP FUNCTION IF EXISTS public.arco_respond(uuid, text, text);
DROP FUNCTION IF EXISTS public.arco_set_status(uuid, text, text);
DROP FUNCTION IF EXISTS public.arco_lock_request(uuid);
DROP FUNCTION IF EXISTS public.arco_notify_new();
DROP FUNCTION IF EXISTS public.arco_submit(jsonb);
DROP FUNCTION IF EXISTS public.arco_add_business_days(date, integer);
DROP FUNCTION IF EXISTS public.arco_is_business_day(date);
DROP FUNCTION IF EXISTS public.arco_today();

DROP TABLE IF EXISTS public.arco_request_events;
DROP TABLE IF EXISTS public.arco_requests;
DROP TABLE IF EXISTS public.arco_counters;
DROP TABLE IF EXISTS public.arco_non_working_days;
DROP TABLE IF EXISTS public.arco_settings;
