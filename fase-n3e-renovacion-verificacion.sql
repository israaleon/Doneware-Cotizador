-- =============================================================================
-- COTIZACIÓN RENOVADA — VERIFICACIÓN (solo lectura)
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-idioma-migracion.sql, fase-n3d-vigencia-migracion.sql y fase-n3d-contratacion-vencida-migracion.sql.
-- Generado por N3-C3-local/renovacion/sql/generar_sql_renovacion.cjs.
-- Cada fila devuelve esperado/real. Todo debe coincidir.
-- =============================================================================

SELECT 'columna quotes.renewal' AS comprobacion, true AS esperado, EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quotes' AND column_name = 'renewal') AS real
UNION ALL SELECT 'nueve plantillas de renovación en app_config', true, (SELECT count(*) = 9 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_config' AND column_name LIKE 'renewal%')
UNION ALL SELECT 'disparador de renovación habilitado', true, EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND tgname = 'trg_quote_renewal_gate' AND tgenabled = 'O')
UNION ALL SELECT 'cuerpo de quote_protected_columns', true, (SELECT md5(replace(prosrc, E'\r', '')) = 'b6b4d8bc617b216ff42b3ae20a7b4d0f' FROM pg_proc WHERE oid = to_regprocedure('public.quote_protected_columns()'))
UNION ALL SELECT 'cuerpo de quote_publication_guard', true, (SELECT md5(replace(prosrc, E'\r', '')) = '9e2e673edcdd4ecaefaaa8adaf345a73' FROM pg_proc WHERE oid = to_regprocedure('public.quote_publication_guard()'))
UNION ALL SELECT 'cuerpo de quote_public_doc', true, (SELECT md5(replace(prosrc, E'\r', '')) = '272d01c4b8b2becf6eff555cae900aaf' FROM pg_proc WHERE oid = to_regprocedure('public.quote_public_doc(jsonb,timestamptz)'))
UNION ALL SELECT 'cuerpo de quote_publication_divergence', true, (SELECT md5(replace(prosrc, E'\r', '')) = 'bbc151a6c62b4819f7b0e96106ff07f1' FROM pg_proc WHERE oid = to_regprocedure('public.quote_publication_divergence(uuid)'))
UNION ALL SELECT 'quote_today_mx: authenticated sí, anon no', true, has_function_privilege('authenticated', 'public.quote_today_mx()', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.quote_today_mx()', 'EXECUTE')
UNION ALL SELECT 'disparador cerrado a roles de aplicación', true, NOT has_function_privilege('anon', 'public.quote_renewal_gate()', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.quote_renewal_gate()', 'EXECUTE')
UNION ALL SELECT 'ninguna publicación con marca distinta a su documento', true, NOT EXISTS (SELECT 1 FROM public.quotes WHERE content_revision IS NOT NULL AND renewal IS DISTINCT FROM (published_snapshot -> 'renewal'));
