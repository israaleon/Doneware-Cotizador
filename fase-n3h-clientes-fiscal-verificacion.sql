-- =============================================================================
-- N3-H — CLIENTES: VERIFICACIÓN de fase-n3h-clientes-fiscal-migracion.sql (solo lectura salvo la prueba de la restricción, que se revierte)
-- Cada consulta debe devolver ok = true.
-- =============================================================================
SELECT 'columna person_type existe (text, nullable)' AS prueba,
       EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'person_type'
                 AND data_type = 'text' AND is_nullable = 'YES' AND column_default IS NULL) AS ok;

SELECT 'restricción clients_person_type_check existe' AS prueba,
       EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.clients'::regclass AND conname = 'clients_person_type_check') AS ok;

-- La migración no rellena filas: ningún cliente creado antes tiene código salvo que la persona lo haya capturado después.
SELECT 'restricción kind persona/empresa intacta' AS prueba,
       EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.clients'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%persona%empresa%') AS ok;

-- Prueba de la restricción (se revierte): un código inválido debe rechazarse.
BEGIN;
DO $$
DECLARE rechazado boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.clients (name, person_type) VALUES ('__verificacion__', 'XXXX');
  EXCEPTION WHEN check_violation THEN rechazado := true;
  END;
  RAISE NOTICE 'código inválido rechazado: %', rechazado;
END $$;
ROLLBACK;
