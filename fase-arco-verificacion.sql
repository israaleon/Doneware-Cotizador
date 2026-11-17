-- =============================================================================
-- SOLICITUDES ARCO — VERIFICACIÓN (solo lectura) de fase-arco-migracion.sql
-- =============================================================================
-- ESTADO: ARCHIVO PARA REVISIÓN. Todo son SELECT; no modifican nada. Ejecuta la sección A ANTES y la C DESPUÉS de aplicar la
-- migración (SQL Editor, por bloques). Cada consulta indica el resultado esperado.
-- =============================================================================

-- ---- A. ANTES de migrar -------------------------------------------------------------------------------------------
-- A.1 Esperado: 0 filas (ningún objeto arco_* existe; si existe alguno, NO aplicar sin revisar).
SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'arco\_%' ESCAPE '\';
SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'arco\_%' ESCAPE '\';

-- A.2 Esperado: 1 fila (auth.uid() y auth.role() existen) y gen_random_uuid disponible.
SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'auth' AND p.proname IN ('uid','role') ORDER BY 1;
SELECT proname FROM pg_proc WHERE proname = 'gen_random_uuid';

-- A.3 pg_net (para el correo de aviso). Esperado: 1 fila en cada consulta si está habilitado; si no hay filas, la migración funciona igual
--     pero el correo de aviso no se podrá solicitar hasta habilitar la extensión (Database → Extensions → pg_net).
SELECT extname, extversion FROM pg_extension WHERE extname = 'pg_net';
SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'net' AND p.proname = 'http_post';

-- ---- C. DESPUÉS de migrar -----------------------------------------------------------------------------------------
-- C.1 Esperado: 5 tablas, todas con RLS activo (relrowsecurity = true).
SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'arco\_%' ESCAPE '\' ORDER BY 1;

-- C.2 Esperado: SOLO 2 filas, ambas para el rol authenticated con SELECT (arco_requests y arco_request_events). Ninguna para anon ni PUBLIC.
SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND table_name LIKE 'arco\_%' ESCAPE '\' AND grantee IN ('anon','authenticated','PUBLIC') ORDER BY 1, 2, 3;

-- C.3 Esperado: 2 políticas (SELECT, authenticated).
SELECT tablename, policyname, cmd, roles, qual FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'arco\_%' ESCAPE '\' ORDER BY 1, 2;

-- C.4 EXECUTE por función. Esperado: arco_submit → anon y authenticated; arco_set_status, arco_respond, arco_add_note, arco_assign, arco_set_identity,
--     arco_extend, arco_anonymize, arco_assignable_users, arco_get_settings, arco_set_default_assignee, arco_badge → SOLO authenticated;
--     arco_today, arco_is_business_day, arco_add_business_days, arco_notify_new, arco_lock_request → ninguno (false, false).
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
       p.prosecdef                                               AS security_definer,
       p.proconfig                                               AS config
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname LIKE 'arco\_%' ESCAPE '\' ORDER BY 1;

-- C.5 Esperado: 1 trigger (trg_arco_notify_new, AFTER INSERT) y 1 fila de arco_settings (id = 1).
SELECT tgname, pg_get_triggerdef(t.oid) FROM pg_trigger t WHERE tgrelid = 'public.arco_requests'::regclass AND NOT tgisinternal;
SELECT id, default_assignee, (notify_url IS NOT NULL AND notify_url <> '') AS notify_configurado, app_url FROM public.arco_settings;

-- C.6 Esperado: ningún objeto existente fue modificado (solo existen los objetos arco_*): conteo de tablas/funciones arco_* = 5 / 17.
SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'arco\_%' ESCAPE '\') AS tablas,
       (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'arco\_%' ESCAPE '\') AS funciones;

-- ---- D. CONFIGURACIÓN POSTERIOR (se ejecuta a mano, una sola vez; NO es solo lectura) --------------------------------
-- UPDATE public.arco_settings SET app_url = 'https://TU-DOMINIO-DE-DONNIE', notify_url = 'https://script.google.com/macros/s/…/exec' WHERE id = 1;
-- Festivos oficiales que NO cuentan como días hábiles (ejemplo):
-- INSERT INTO public.arco_non_working_days (day, note) VALUES ('2026-12-25', 'Navidad') ON CONFLICT DO NOTHING;
