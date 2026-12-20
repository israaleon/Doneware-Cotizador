-- =============================================================================
-- N3-H — CLIENTES: REVERSA PROPUESTA de fase-n3h-clientes-fiscal-migracion.sql
-- =============================================================================
-- ESTADO: ARCHIVO PARA REVISIÓN. Probada solo en el Postgres local de laboratorio. No ejecutada en ninguna base remota.
-- ADVERTENCIA DE DATOS: DROP COLUMN destruye los códigos person_type ya capturados (PERSFIS/PERFACEM/PERSMOR). Antes de ejecutar, respalda:
--     COPY (SELECT id, kind, person_type FROM public.clients WHERE person_type IS NOT NULL) TO STDOUT WITH CSV HEADER;
-- clients.kind, razon_social, rfc y regimen_fiscal NO se tocan. La aplicación con este código desplegado lee person_type con select('*') y
-- lo escribe al guardar un cliente: reversa SQL y reversa de código deben ir juntas.
-- =============================================================================

BEGIN;
ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_person_type_check;
ALTER TABLE public.clients DROP COLUMN IF EXISTS person_type;
COMMIT;
