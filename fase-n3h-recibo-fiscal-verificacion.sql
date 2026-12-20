-- N3-H — DATOS FISCALES EN EL RECIBO · VERIFICACIÓN (solo lectura). Cada fila debe tener ok = true.
SELECT 'núcleo contractual con congelado fiscal' AS comprobacion,
       (SELECT md5(replace(prosrc, E'\r', '')) = '09081c9c36d5df34462e114c284120c9' FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)')) AS ok
UNION ALL SELECT 'comentario de la migración',
       coalesce((SELECT obj_description(oid, 'pg_proc') LIKE 'doneware:n3h-recibo-fiscal:v1%' FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)')), false)
UNION ALL SELECT 'sin EXECUTE para roles de aplicación',
       NOT has_function_privilege('anon', 'public._contract_quote_core(uuid,text,uuid,text)', 'EXECUTE')
       AND NOT has_function_privilege('authenticated', 'public._contract_quote_core(uuid,text,uuid,text)', 'EXECUTE')
       AND NOT has_function_privilege('service_role', 'public._contract_quote_core(uuid,text,uuid,text)', 'EXECUTE')
UNION ALL SELECT 'client_snapshot sigue protegido en recibos',
       (SELECT prosrc ~ 'client_snapshot' FROM pg_proc WHERE oid = to_regprocedure('public.quote_receipt_guard()'))
UNION ALL SELECT 'recibos anteriores intactos (sin client_snapshot fiscal inventado)',
       NOT EXISTS (SELECT 1 FROM public.quotes WHERE status = 'recibo' AND receipt_format IS NULL AND client_snapshot IS NOT NULL);
