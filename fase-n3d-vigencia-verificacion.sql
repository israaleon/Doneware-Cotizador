-- =============================================================================
-- VIGENCIA, ENLACE ESTABLE Y PRIVACIDAD DEL NOMBRE — VERIFICACIÓN (solo lectura)
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-idioma-migracion.sql. Generado por N3-C3-local/vigencia/sql/generar_sql_vigencia.cjs.
-- Cada fila devuelve esperado/real. Todo debe decir ok = true.
-- =============================================================================

SELECT 'disparador de vigencia habilitado' AS comprobacion, true AS esperado,
       EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND tgname = 'trg_quote_validity_publication_gate' AND tgenabled = 'O') AS real
UNION ALL SELECT 'accept_quote_by_token no maneja nombre', true, (SELECT prosrc !~ 'v_name' FROM pg_proc WHERE oid = to_regprocedure('public.accept_quote_by_token(text,uuid,text,boolean,smallint)'))
UNION ALL SELECT 'regla de evidencia admite nombre ausente', true, (SELECT pg_get_constraintdef(oid) LIKE '%accepted_by_name IS NULL%' FROM pg_constraint WHERE conname = 'quote_acceptance_events_acceptance_ck')
UNION ALL SELECT 'service_role ejecuta accept; anon/authenticated no', true,
       has_function_privilege('service_role', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE')
       AND NOT has_function_privilege('anon', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE')
       AND NOT has_function_privilege('authenticated', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE')
UNION ALL SELECT 'función del disparador cerrada a roles de aplicación', true,
       NOT has_function_privilege('anon', 'public.quote_validity_publication_gate()', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.quote_validity_publication_gate()', 'EXECUTE')
UNION ALL SELECT 'regla de vencimiento intacta (00:00 CDMX del día siguiente)', true,
       public.quote_acceptance_expires_at('2026-12-10') = timestamptz '2026-12-11 00:00:00-06'
UNION ALL SELECT 'ninguna cotización publicada con vigencia nula', true, NOT EXISTS (SELECT 1 FROM public.quotes WHERE content_revision IS NOT NULL AND valid_until IS NULL);
