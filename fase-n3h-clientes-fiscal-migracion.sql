-- =============================================================================
-- N3-H — CLIENTES: captura fiscal compartida (Clientes + Cotizador). MIGRACIÓN PROPUESTA.
-- =============================================================================
-- ESTADO: ARCHIVO PARA REVISIÓN. Probada SOLO en el Postgres local de laboratorio. No ejecutada en ninguna base remota;
-- aplicarla en producción queda para el cierre de la ronda y requiere orden expresa.
--
-- QUÉ HACE: agrega a public.clients la columna opcional person_type (código previsto del tipo de persona):
--   PERSFIS  = persona física                      → la interfaz la muestra como «Persona»
--   PERFACEM = persona física con act. empresarial → «Persona»
--   PERSMOR  = persona moral                       → «Empresa»
-- No hay valor por defecto ni relleno de filas existentes: los clientes actuales quedan con person_type NULL y
-- la interfaz sigue leyendo clients.kind ('persona' | 'empresa') para ellos. Nada se deduce del RFC.
-- Se reutilizan las columnas existentes kind, razon_social, rfc y regimen_fiscal; no se crean más columnas ni tablas,
-- y no se tocan políticas, permisos, triggers ni datos de cotizaciones (client_snapshot es jsonb y no cambia de esquema).
-- =============================================================================

BEGIN;

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS person_type text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.clients'::regclass AND conname = 'clients_person_type_check'
  ) THEN
    ALTER TABLE public.clients
      ADD CONSTRAINT clients_person_type_check
      CHECK (person_type IS NULL OR person_type IN ('PERSFIS', 'PERFACEM', 'PERSMOR'));
  END IF;
END $$;

COMMENT ON COLUMN public.clients.person_type IS
  'Código previsto del tipo de persona (PERSFIS/PERFACEM = Persona, PERSMOR = Empresa). Opcional; nunca se deduce del RFC. clients.kind sigue siendo el valor persona/empresa.';

COMMIT;
