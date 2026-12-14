-- CONTRATACIÓN MANUAL — VERIFICACIÓN (solo lectura). Todo debe decir ok = true. ARCHIVO PARA REVISIÓN; no aplicado en remoto.
SELECT 'contract_quote con revisión de vigencia (PB041)' AS comprobacion, true AS esperado,
       (SELECT prosrc ~ 'PB041' AND prosrc ~ 'quote_acceptance_is_open' FROM pg_proc WHERE oid = to_regprocedure('public.contract_quote(uuid,text)')) AS real
UNION ALL SELECT 'sigue delegando en el núcleo', true, (SELECT prosrc ~ '_contract_quote_core' FROM pg_proc WHERE oid = to_regprocedure('public.contract_quote(uuid,text)'))
UNION ALL SELECT 'SECURITY DEFINER con search_path fijo', true, (SELECT prosecdef AND coalesce(proconfig::text, '') LIKE '%search_path%' FROM pg_proc WHERE oid = to_regprocedure('public.contract_quote(uuid,text)'))
UNION ALL SELECT 'anon sin EXECUTE', true, NOT has_function_privilege('anon', 'public.contract_quote(uuid,text)', 'EXECUTE')
UNION ALL SELECT 'regla de vencimiento intacta (00:00 CDMX del día siguiente)', true, public.quote_acceptance_expires_at('2026-12-10') = timestamptz '2026-12-11 00:00:00-06';
