-- =============================================================================
-- N3-C.3 — RECIBO CON DATOS CONGELADOS Y PDF GUARDADO · VERIFICACIÓN (SOLO LECTURA)
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-moneda-migracion.sql. Generado por N3-C3-local/bloque1/sql/generar_sql_recibo.mjs.
-- =============================================================================
-- Una sola consulta: cada fila es una comprobación. Todo debe decir PASS después de aplicar la migración.
-- Nota: la verificación de Moneda debe correrse ANTES de esta migración (aquí cambia la huella del núcleo contractual).
SELECT n, comprobacion, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS resultado, detalle FROM (
  SELECT 1 AS n, 'columnas de recibo presentes' AS comprobacion,
         (SELECT count(*) = 5 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quotes' AND column_name IN ('receipt_format', 'receipt_logo', 'receipt_pdf_path', 'receipt_pdf_sha256', 'receipt_pdf_confirmed_at')) AS ok,
         NULL::text AS detalle
  UNION ALL SELECT 2, 'reglas de coherencia validadas',
         (SELECT count(*) = 2 FROM pg_constraint WHERE conrelid = 'public.quotes'::regclass AND conname IN ('quotes_receipt_format_ck', 'quotes_receipt_pdf_ck') AND convalidated), NULL
  UNION ALL SELECT 3, 'núcleo contractual con el cuerpo esperado',
         (SELECT md5(replace(prosrc, E'\r', '')) = '6c7d34ee51a088ab605c94aa95898d9d' FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)')),
         (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)'))
  UNION ALL SELECT 4, 'funciones internas sin EXECUTE para roles de aplicación',
         NOT EXISTS (SELECT 1 FROM (VALUES ('public._contract_quote_core(uuid,text,uuid,text)'), ('public.receipt_logo_ref(jsonb)'), ('public.quote_receipt_guard()')) f(sig),
                       (VALUES ('anon'), ('authenticated'), ('service_role')) r(rol) WHERE has_function_privilege(r.rol, f.sig, 'EXECUTE')), NULL
  UNION ALL SELECT 5, 'register_receipt_pdf solo para personal autenticado',
         has_function_privilege('authenticated', 'public.register_receipt_pdf(uuid,text)', 'EXECUTE')
         AND NOT has_function_privilege('anon', 'public.register_receipt_pdf(uuid,text)', 'EXECUTE')
         AND NOT has_function_privilege('service_role', 'public.register_receipt_pdf(uuid,text)', 'EXECUTE'), NULL
  UNION ALL SELECT 6, 'disparador de protección habilitado',
         EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND tgname = 'trg_quote_receipt_guard' AND tgenabled = 'O'), NULL
  UNION ALL SELECT 7, 'políticas RESTRICTIVE de archivos de recibos',
         (SELECT count(*) = 2 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
           AND policyname IN ('receipt_assets_protect_update', 'receipt_assets_protect_delete') AND permissive = 'RESTRICTIVE'),
         (SELECT string_agg(policyname || ':' || cmd, ', ' ORDER BY policyname) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects')
  UNION ALL SELECT 8, 'PDF confirmados: todos tienen su archivo',
         NOT EXISTS (SELECT 1 FROM public.quotes q WHERE q.receipt_pdf_path IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'quote_documents' AND o.name = q.receipt_pdf_path AND o.archived_at IS NULL AND NOT o.is_delete_marker)),
         (SELECT 'confirmados=' || count(*) FROM public.quotes WHERE receipt_pdf_path IS NOT NULL)
  UNION ALL SELECT 9, 'logos referenciados: el archivo sigue siendo el mismo',
         NOT EXISTS (SELECT 1 FROM public.quotes q WHERE q.receipt_logo ->> 'state' = 'stored' AND NOT EXISTS (
           SELECT 1 FROM storage.objects o WHERE o.bucket_id = q.receipt_logo ->> 'bucket' AND o.name = q.receipt_logo ->> 'name' AND o.id::text = q.receipt_logo ->> 'object_id'
             AND (o.metadata ->> 'eTag') IS NOT DISTINCT FROM (q.receipt_logo ->> 'etag') AND o.archived_at IS NULL AND NOT o.is_delete_marker)),
         NULL
  UNION ALL SELECT 10, 'recibos por tipo (informativo)', true,
         (SELECT 'anteriores=' || count(*) FILTER (WHERE receipt_format IS NULL) || ', nuevos=' || count(*) FILTER (WHERE receipt_format = 1)
                 || ', sin PDF confirmado=' || count(*) FILTER (WHERE receipt_format = 1 AND receipt_pdf_path IS NULL)
                 || ', logo no disponible=' || count(*) FILTER (WHERE receipt_logo ->> 'state' = 'unavailable')
            FROM public.quotes WHERE status = 'recibo')
) t ORDER BY n;
