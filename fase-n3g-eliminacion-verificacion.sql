-- fase-n3g-eliminacion-verificacion.sql — SOLO LECTURA. Una fila por comprobación; todas deben decir PASS
-- (la última dice PENDIENTE hasta aplicar el paso 2, fase-n3g-eliminacion-cierre.sql).
WITH chk(n, nombre, ok) AS (
  VALUES
  (1, 'columnas de eliminación en quotes',
     (SELECT count(*) = 4 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quotes'
        AND column_name IN ('deleted_at', 'deleted_by', 'deleted_reason', 'delete_request_id'))),
  (2, 'restricción quotes_deleted_ck validada',
     EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotes_deleted_ck' AND conrelid = 'public.quotes'::regclass AND convalidated)),
  (3, 'cola con RLS y sin políticas',
     (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.quote_cleanup_tasks'::regclass)
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'quote_cleanup_tasks')),
  (4, 'authenticated y anon no leen ni escriben la cola',
     NOT has_table_privilege('authenticated', 'public.quote_cleanup_tasks', 'SELECT,INSERT,UPDATE,DELETE')
     AND NOT has_table_privilege('anon', 'public.quote_cleanup_tasks', 'SELECT,INSERT,UPDATE,DELETE')),
  (5, 'disparadores de congelación',
     (SELECT count(*) = 6 FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
        ('trg_quote_deleted_guard', 'trg_services_quote_deleted', 'trg_tokens_quote_deleted', 'trg_revision_links_quote_deleted', 'trg_link_requests_quote_deleted', 'trg_zz_quote_deleted_preserve'))),
  (6, 'políticas de ocultación y de Storage (todas RESTRICTIVE)',
     (SELECT count(*) = 4 FROM pg_policies WHERE permissive = 'RESTRICTIVE' AND policyname IN
        ('quotes_hide_deleted', 'services_hide_deleted', 'quote_documents_deleted_insert', 'quote_documents_deleted_update'))),
  (7, 'quote_delete: solo authenticated',
     has_function_privilege('authenticated', 'public.quote_delete(uuid,uuid,uuid,text)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.quote_delete(uuid,uuid,uuid,text)', 'EXECUTE')
     AND NOT has_function_privilege('service_role', 'public.quote_delete(uuid,uuid,uuid,text)', 'EXECUTE')),
  (8, 'procesamiento de la cola: solo service_role',
     has_function_privilege('service_role', 'public.quote_cleanup_claim(uuid,uuid[])', 'EXECUTE')
     AND NOT has_function_privilege('authenticated', 'public.quote_cleanup_claim(uuid,uuid[])', 'EXECUTE')
     AND NOT has_function_privilege('authenticated', 'public.quote_cleanup_finish(uuid,uuid,boolean,text)', 'EXECUTE')
     AND NOT has_function_privilege('authenticated', 'public.quote_cleanup_sweep(uuid)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.quote_cleanup_claim(uuid,uuid[])', 'EXECUTE')
     AND NOT has_function_privilege('authenticated', 'public.quote_cleanup_add_event(uuid,text,uuid)', 'EXECUTE')),
  (9, 'lecturas nuevas cerradas para anon',
     NOT has_function_privilege('anon', 'public.client_quote_history(uuid)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.client_has_quotes(uuid)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.quote_deleted_info(uuid[])', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.quote_draft_blocked(uuid[])', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.quote_cleanup_status()', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.next_quote_folio(text)', 'EXECUTE')),
  (10, 'funciones SECURITY DEFINER con search_path fijo',
     (SELECT bool_and(prosecdef AND array_to_string(proconfig, ',') LIKE '%search_path=%') FROM pg_proc
       WHERE pronamespace = 'public'::regnamespace AND proname IN
        ('quote_is_deleted', 'quote_deleted_services_guard', 'quote_deleted_child_guard', 'quote_storage_folder_open', 'next_quote_folio', 'quote_delete',
         'client_quote_history', 'client_has_quotes', 'quote_deleted_info', 'quote_draft_blocked', 'quote_cleanup_status', 'quote_cleanup_claim', 'quote_cleanup_finish', 'quote_cleanup_sweep', 'quote_cleanup_add_event'))),
  (11, 'paso 2: borrado físico prohibido',
     EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'quotes' AND policyname = 'quotes_no_direct_delete' AND permissive = 'RESTRICTIVE'))
)
SELECT n, nombre, CASE WHEN ok THEN 'PASS' WHEN n = 11 THEN 'PENDIENTE' ELSE 'FAIL' END AS resultado FROM chk ORDER BY n;
