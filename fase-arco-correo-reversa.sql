-- =============================================================================
-- SOLICITUDES ARCO — REVERSA de fase-arco-correo-migracion.sql
-- =============================================================================
-- Quita la función arco_log_email. Deja las restricciones ampliadas ('correo' permitido y detail hasta 8000): son compatibles con el
-- resto del sistema y volver a restringirlas fallaría si ya existen eventos 'correo'. Si NO hay eventos 'correo', también las restaura.
-- arco_anonymize se deja tal cual (borrar el detalle de eventos 'correo' es inocuo si no existen).
-- =============================================================================
DROP FUNCTION IF EXISTS public.arco_log_email(uuid, boolean, text, text, text);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.arco_request_events WHERE kind = 'correo' OR char_length(coalesce(detail, '')) > 2000) THEN
    ALTER TABLE public.arco_request_events DROP CONSTRAINT IF EXISTS arco_events_kind_check;
    ALTER TABLE public.arco_request_events ADD CONSTRAINT arco_events_kind_check
      CHECK (kind IN ('recibida','estatus','nota','asignacion','identidad','ampliacion','respuesta','aviso','anonimizada'));
    ALTER TABLE public.arco_request_events DROP CONSTRAINT IF EXISTS arco_events_detail_check;
    ALTER TABLE public.arco_request_events ADD CONSTRAINT arco_events_detail_check CHECK (detail IS NULL OR char_length(detail) <= 2000);
  ELSE
    RAISE NOTICE 'Hay eventos de correo o detalles largos: se conservan las restricciones ampliadas.';
  END IF;
END $$;
