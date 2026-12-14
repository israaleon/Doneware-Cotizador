-- =============================================================================
-- N3-C.3 — IDIOMA DEL DOCUMENTO (ESPAÑOL / INGLÉS) · VERIFICACIÓN (SOLO LECTURA)
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-moneda-migracion.sql y fase-n3c3-recibo-migracion.sql. Generado por N3-C3-local/bloque345/sql/generar_sql_idioma.mjs.
-- =============================================================================
-- Una sola consulta: cada fila es una comprobación. Todo debe decir PASS después de aplicar la migración.
SELECT n, comprobacion, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS resultado, detalle FROM (
  SELECT 1 AS n, 'columnas de idioma presentes' AS comprobacion,
         (SELECT count(*) = 4 FROM information_schema.columns WHERE table_schema = 'public' AND (
            (table_name = 'quotes' AND column_name IN ('doc_lang', 'doc_lang_data'))
            OR (table_name = 'quote_acceptance_events' AND column_name IN ('consent_lang', 'consent_text')))) AS ok,
         NULL::text AS detalle
  UNION ALL SELECT 2, 'reglas de coherencia validadas',
         (SELECT count(*) = 2 FROM pg_constraint WHERE conname IN ('quotes_doc_lang_ck', 'quote_acceptance_events_consent_lang_ck') AND convalidated), NULL
  UNION ALL SELECT 3, 'las 9 funciones con el cuerpo esperado',
         (SELECT count(*) = 9 FROM (VALUES
      ('public.quote_snapshot_fields_for(text)','0cf4f64af1092ad004b77ce47c687785'),
      ('public.quote_protected_columns()','a0f45692970aa3cf49b8a557dc7715f3'),
      ('public.quote_publication_guard()','061a9386cbe1d3a7d818b44dca166b65'),
      ('public.quote_public_doc(jsonb,timestamptz)','9beac4f5263d319d99032e94ae84b2b5'),
      ('public.quote_publication_divergence(uuid)','8366de7f8da4bd48ca744dd8ce5882a6'),
      ('public._contract_quote_core(uuid,text,uuid,text)','96b2aa63299c37d5b4709fb05de560b8'),
      ('public.quote_receipt_guard()','47c3fe13862a048a20dade6a66ee74eb'),
      ('public.get_public_quote_by_token(text)','ea4d9564a4a445a1584ce66c3a54384d'),
      ('public.accept_quote_by_token(text,uuid,text,boolean,smallint)','5b997e9b50396aba904dd276d1281ecd')
          ) t(sig, esperado) WHERE (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure(t.sig)) = t.esperado), NULL
  UNION ALL SELECT 4, 'funciones internas sin EXECUTE para roles de aplicación',
         NOT EXISTS (SELECT 1 FROM (VALUES ('public._contract_quote_core(uuid,text,uuid,text)'), ('public.quote_receipt_guard()'), ('public.quote_unit_en(text)'),
                       ('public.quote_tr(jsonb,jsonb)'), ('public.quote_consent_text(smallint)')) f(sig),
                       (VALUES ('anon'), ('authenticated'), ('service_role')) r(rol) WHERE has_function_privilege(r.rol, f.sig, 'EXECUTE')), NULL
  UNION ALL SELECT 5, 'aceptar solo para service_role',
         has_function_privilege('service_role', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE')
         AND NOT has_function_privilege('anon', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE')
         AND NOT has_function_privilege('authenticated', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE'), NULL
  UNION ALL SELECT 6, 'sin objetos de traducción (validadores, interruptor ni disparador de contingencia de inglés)',
         to_regclass('public.quote_language_switch') IS NULL AND to_regprocedure('public.quote_tr_ok(jsonb)') IS NULL
         AND to_regprocedure('public.quote_doc_lang_missing(jsonb,text,jsonb,text,boolean,text,jsonb)') IS NULL
         AND to_regprocedure('public.quote_english_publication_gate()') IS NULL
         AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND tgname = 'trg_quote_english_publication_gate'), NULL
  UNION ALL SELECT 7, 'ninguna cotización o recibo anterior quedó en inglés por la migración',
         NOT EXISTS (SELECT 1 FROM public.quotes WHERE doc_lang = 'en' AND published_snapshot IS NOT NULL AND (published_snapshot ->> 'snapshot_version') <> '3'), NULL
  UNION ALL SELECT 8, 'publicaciones vigentes coherentes (la misma comprobación de siempre)',
         NOT EXISTS (SELECT 1 FROM public.quotes q WHERE q.content_revision IS NOT NULL AND public.quote_publication_divergence(q.id) IS NOT NULL
                       AND (q.published_snapshot ->> 'snapshot_version') = '3'), NULL
  UNION ALL SELECT 9, 'eventos de aceptación: el texto aceptado es el de su versión',
         NOT EXISTS (SELECT 1 FROM public.quote_acceptance_events e WHERE e.consent_text IS NOT NULL AND e.consent_text IS DISTINCT FROM public.quote_consent_text(e.consent_version)), NULL
  UNION ALL SELECT 10, 'documentos por idioma (informativo)', true,
         (SELECT 'español=' || count(*) FILTER (WHERE doc_lang = 'es') || ', inglés=' || count(*) FILTER (WHERE doc_lang = 'en')
                 || ', inglés publicadas=' || count(*) FILTER (WHERE doc_lang = 'en' AND content_revision IS NOT NULL) FROM public.quotes)
) t ORDER BY n;
