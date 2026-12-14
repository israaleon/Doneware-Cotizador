-- =============================================================================
-- N3-C.3 — MONEDA MXN / USD · VERIFICACIÓN (SOLO LECTURA)
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Generado por N3-C3-local/lab-sql/generar_sql.mjs a partir de los cuerpos vigentes (bloque 5, migraciones 1, 3 y 4).
-- =============================================================================
-- Una sola consulta: cada fila es una comprobación. Todo debe decir PASS después de aplicar la migración.
WITH f(sig, despues, antes) AS (VALUES
      ('public.quote_protected_columns()','86d319d46906e9849dbc0a351a900718','7bda9c05277081a3c63ae840bec36689'),
      ('public.quote_publication_guard()','b1484004afdcc35677eb5632cf59b5b6','2a34a2f28ce858debd18113910f90942'),
      ('public.quote_public_doc(jsonb,timestamptz)','964ae74526848a218669b0a16f6f832b','9ceb7502db89b78132cb3e91f4caace0'),
      ('public.quote_publication_divergence(uuid)','0cb1f2e23d7c0007f4a2e681822e598f','37a204d17ecf26493c5164dd8b0d3bd4'),
      ('public._contract_quote_core(uuid,text,uuid,text)','8c1123f02456c90969e5cba09728e2a6','645218061390fc404fc5133a736acb69')
)
SELECT n, comprobacion, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS resultado, detalle FROM (
  SELECT 1 AS n, 'columnas de moneda presentes' AS comprobacion,
         (SELECT count(*) = 3 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quotes' AND column_name IN ('currency','fx_usd_mxn','discount_fx')) AS ok,
         (SELECT string_agg(column_name || ':' || data_type, ', ' ORDER BY column_name) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quotes' AND column_name IN ('currency','fx_usd_mxn','discount_fx')) AS detalle
  UNION ALL SELECT 2, 'CHECK de coherencia validado',
         EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.quotes'::regclass AND conname = 'quotes_currency_ck' AND convalidated), NULL
  UNION ALL SELECT 3, 'funciones reemplazadas con el cuerpo esperado',
         (SELECT bool_and(md5(replace(p.prosrc, E'\r', '')) = f.despues) AND count(*) = 5 FROM f JOIN pg_proc p ON p.oid = to_regprocedure(f.sig)),
         (SELECT string_agg(f.sig || '=' || md5(replace(p.prosrc, E'\r', '')), ' | ') FROM f JOIN pg_proc p ON p.oid = to_regprocedure(f.sig))
  UNION ALL SELECT 4, 'quote_snapshot_fields_for sin EXECUTE para roles de aplicación',
         to_regprocedure('public.quote_snapshot_fields_for(text)') IS NOT NULL
         AND NOT has_function_privilege('anon', 'public.quote_snapshot_fields_for(text)', 'EXECUTE')
         AND NOT has_function_privilege('authenticated', 'public.quote_snapshot_fields_for(text)', 'EXECUTE'), NULL
  UNION ALL SELECT 5, 'núcleo contractual sin EXECUTE para roles de aplicación',
         NOT has_function_privilege('anon', 'public._contract_quote_core(uuid,text,uuid,text)', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public._contract_quote_core(uuid,text,uuid,text)', 'EXECUTE')
         AND NOT has_function_privilege('service_role', 'public._contract_quote_core(uuid,text,uuid,text)', 'EXECUTE'), NULL
  UNION ALL SELECT 6, 'trigger de publicación habilitado',
         EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND tgname = 'trg_quote_publication_guard' AND tgenabled = 'O'), NULL
  UNION ALL SELECT 7, 'publicaciones vigentes: ninguna con moneda distinta de su versión de snapshot',
         NOT EXISTS (SELECT 1 FROM public.quotes WHERE content_revision IS NOT NULL AND currency <> CASE published_snapshot ->> 'snapshot_version' WHEN '2' THEN 'USD' ELSE 'MXN' END),
         (SELECT 'publicadas=' || count(*) FROM public.quotes WHERE content_revision IS NOT NULL)
  UNION ALL SELECT 8, 'filas por moneda (informativo)', true,
         (SELECT string_agg(currency || '=' || c, ', ') FROM (SELECT currency, count(*) AS c FROM public.quotes GROUP BY currency) x)
  UNION ALL SELECT 9, 'interruptor USD: con RLS y sin acceso directo de roles de aplicación',
         (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.quote_currency_switch'))
         AND NOT has_table_privilege('anon', 'public.quote_currency_switch', 'SELECT,INSERT,UPDATE,DELETE')
         AND NOT has_table_privilege('authenticated', 'public.quote_currency_switch', 'SELECT,INSERT,UPDATE,DELETE'), NULL
  UNION ALL SELECT 10, 'consulta del interruptor: authenticated sí, anon no; función del trigger sin EXECUTE',
         has_function_privilege('authenticated', 'public.quote_usd_publishing_enabled()', 'EXECUTE')
         AND NOT has_function_privilege('anon', 'public.quote_usd_publishing_enabled()', 'EXECUTE')
         AND NOT has_function_privilege('authenticated', 'public.quote_usd_publication_gate()', 'EXECUTE'), NULL
  UNION ALL SELECT 11, 'trigger de contingencia habilitado',
         EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND tgname = 'trg_quote_usd_publication_gate' AND tgenabled = 'O'), NULL
  UNION ALL SELECT 12, 'estado del interruptor (informativo)', true,
         (SELECT CASE WHEN usd_publishing THEN 'publicación USD HABILITADA' ELSE 'publicación USD DESHABILITADA' END FROM public.quote_currency_switch WHERE id)
) t ORDER BY n;
