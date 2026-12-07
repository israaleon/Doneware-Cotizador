-- =============================================================================
-- N3-C.2 — BORRADORES: VERIFICACIÓN (solo lectura) de fase-n3c2-borradores-migracion.sql
-- =============================================================================
-- ESTADO: ARCHIVO PARA REVISIÓN. Todo son SELECT; no modifica nada. Ejecutar la sección A ANTES y la C DESPUÉS de
-- aplicar la migración (en el SQL Editor, por bloques). Cada consulta indica el resultado esperado.
-- =============================================================================

-- ---- A. ANTES de migrar ------------------------------------------------------------------------------------------
-- A.1 Esperado: 0 filas (la tabla aún no existe; si existe, NO aplicar la migración sin revisar).
SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'quote_drafts';

-- A.2 Esperado: 0 filas (ninguna función quote_draft_* existe).
SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname LIKE 'quote_draft_%';

-- A.3 Esperado: 1 fila cada una (dependencias: quotes con id/content_revision/lifecycle_status; auth.users; auth.uid()).
SELECT column_name, data_type FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'quotes' AND column_name IN ('id','content_revision','lifecycle_status');
SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'auth' AND p.proname = 'uid';

-- A.4 RESERVA DE ID DE COTIZACIÓN (el formulario inserta en quotes con un id elegido por el cliente). Esperado: quotes.id con DEFAULT (gen_random_uuid() o similar), is_generated = 'NEVER' e
-- identity_generation NULL (si fuera GENERATED ALWAYS, un INSERT con id explícito fallaría y habría que ajustar la estrategia ANTES de desplegar el código).
SELECT column_name, data_type, column_default, is_generated, identity_generation FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'quotes' AND column_name = 'id';

-- A.5 Esperado: la política de INSERT de quotes para authenticated NO restringe el valor de id (with_check sin referencias a id) y NINGÚN trigger BEFORE INSERT reescribe NEW.id
-- (el único trigger conocido, trg_set_quote_valid_until, solo calcula valid_until).
SELECT policyname, cmd, roles, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = 'quotes' AND cmd IN ('INSERT','ALL');
SELECT tgname, pg_get_triggerdef(t.oid) FROM pg_trigger t WHERE tgrelid = 'public.quotes'::regclass AND NOT tgisinternal;

-- ---- C. DESPUÉS de migrar -----------------------------------------------------------------------------------------
-- C.1 Esperado: 1 fila, relrowsecurity = true.
SELECT c.relname, c.relrowsecurity AS rls_activo, c.relforcerowsecurity AS rls_forzado
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'quote_drafts';

-- C.2 Esperado: 1 política (quote_drafts_owner, ALL, roles {authenticated}) con user_id = auth.uid().
SELECT policyname, cmd, roles, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = 'quote_drafts';

-- C.3 PERMISOS DE TABLA. Esperado: false en TODAS las filas para anon y authenticated (acceso directo denegado).
SELECT r.rolname,
       has_table_privilege(r.rolname, 'public.quote_drafts', 'SELECT') AS puede_select,
       has_table_privilege(r.rolname, 'public.quote_drafts', 'INSERT') AS puede_insert,
       has_table_privilege(r.rolname, 'public.quote_drafts', 'UPDATE') AS puede_update,
       has_table_privilege(r.rolname, 'public.quote_drafts', 'DELETE') AS puede_delete
  FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','postgres') ORDER BY r.rolname;

-- C.4 service_role / postgres: RLS NO los restringe (rolbypassrls = true); su acceso depende SOLO de los GRANT de C.3.
-- Esperado: service_role y postgres con rolbypassrls = true (por eso no se afirma que RLS los limite).
SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','postgres') ORDER BY rolname;

-- C.5 FUNCIONES. Esperado: 7 filas, security_definer = true, config con search_path=public, pg_temp.
SELECT p.proname, p.prosecdef AS security_definer, p.proconfig AS config, pg_get_userbyid(p.proowner) AS dueño
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname LIKE 'quote_draft_%' ORDER BY p.proname;

-- C.6 PERMISOS DE FUNCIONES. Esperado: anon = false y authenticated = true en las 7.
SELECT p.proname,
       has_function_privilege('anon',          p.oid, 'EXECUTE') AS anon_ejecuta,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_ejecuta
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname LIKE 'quote_draft_%' ORDER BY p.proname;

-- C.7 RESTRICCIONES e ÍNDICES. Esperado: restricciones quote_drafts_*_check (tipo, estado, versión, payload objeto,
-- tamaño ≤ 262144, nombre ≤ 200) y los índices quote_drafts_user_updated_idx, quote_drafts_one_open_per_source (UNIQUE parcial) y quote_drafts_reserved_quote_uk (UNIQUE parcial sobre linked_quote_id).
SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.quote_drafts'::regclass ORDER BY conname;
SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'quote_drafts' ORDER BY indexname;

-- C.7b linked_quote_id NO debe tener clave foránea (se reserva ANTES de que exista la fila). Esperado: FK solo en user_id (auth.users), source_quote_id y published_quote_id.
SELECT a.attname AS columna, c.confrelid::regclass AS referencia FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
 WHERE c.conrelid = 'public.quote_drafts'::regclass AND c.contype = 'f' ORDER BY 1;

-- C.7c ÍNDICE ÚNICO DE RESERVA. Esperado: 1 fila, indisunique = true, con predicado (linked_quote_id IS NOT NULL): un id reservado pertenece a UN solo borrador entre todos los usuarios.
SELECT i.relname AS indice, x.indisunique, pg_get_expr(x.indpred, x.indrelid) AS predicado
  FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
 WHERE x.indrelid = 'public.quote_drafts'::regclass AND i.relname = 'quote_drafts_reserved_quote_uk';

-- C.9 LAS GUARDAS ESTÁN EN LAS FUNCIONES INSTALADAS. Esperado (2 filas): quote_draft_mark_published → (false, false, true); quote_draft_reserve_quote → (true, true, false) [columnas: rechaza_id_existente_o_ajeno, traduce_unique_violation, ata_a_reservada_u_origen].
SELECT p.proname,
       position('id_unavailable' in p.prosrc) > 0 AS rechaza_id_existente_o_ajeno,
       position('unique_violation' in p.prosrc) > 0 AS traduce_unique_violation,
       position('quote_mismatch' in p.prosrc) > 0 AS ata_a_reservada_u_origen
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname IN ('quote_draft_reserve_quote','quote_draft_mark_published') ORDER BY 1;

-- C.10 TRIGGER DE PROTECCIÓN EN quotes. Esperado: 1 fila, habilitado (tgenabled = 'O'), BEFORE INSERT FOR EACH ROW; y en total 3 triggers no internos en quotes: trg_quote_publication_guard,
-- trg_quote_reserved_id_guard y trg_set_quote_valid_until (los dos existentes SIN cambios).
SELECT t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS definicion FROM pg_trigger t WHERE t.tgrelid = 'public.quotes'::regclass AND NOT t.tgisinternal ORDER BY t.tgname;

-- C.11 FUNCIÓN DE LA GUARDA. Esperado: security_definer = true, config search_path=public, pg_temp; EXECUTE denegado a anon, authenticated y service_role (false, false, false; solo la dispara el trigger); el bloqueo 'quote_id:' está presente
-- en la guarda Y en quote_draft_reserve_quote (bloqueo compartido); el error es el neutro (sqlstate 42501).
SELECT p.proname, p.prosecdef AS security_definer, p.proconfig AS config,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_ejecuta, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_ejecuta, has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_ejecuta,
       position('quote_id:' in p.prosrc) > 0 AS usa_bloqueo_compartido, position('42501' in p.prosrc) > 0 AS error_neutro
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname = 'quote_reserved_id_guard';
SELECT p.proname, position('quote_id:' in p.prosrc) > 0 AS usa_bloqueo_compartido
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'quote_draft_reserve_quote';

-- C.12 NADA AJENO CAMBIÓ. Esperado: las políticas de quotes siguen siendo EXACTAMENTE las 3 de antes de migrar (PERMISSIVE «authenticated all quotes» ALL; RESTRICTIVE quotes_delete_lock; RESTRICTIVE quotes_update_lock)
-- y los privilegios de tabla de quotes no cambiaron (anon/authenticated/service_role con SELECT/INSERT/UPDATE/DELETE, como en R.9 previo).
SELECT policyname, permissive, cmd FROM pg_policies WHERE schemaname = 'public' AND tablename = 'quotes' ORDER BY policyname;

-- C.8 SIN EFECTOS COLATERALES. Esperado: 0 triggers propios en quote_drafts (el único trigger nuevo está en quotes: ver C.10); ninguna función quote_draft_* referencia quotes en escritura,
-- clients, storage ni folios (solo lectura de quotes para validar existencia). Revisión manual del cuerpo:
SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.quote_drafts'::regclass AND NOT tgisinternal;
