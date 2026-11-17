-- =============================================================================
-- SOLICITUDES ARCO — MIGRACIÓN 2: registrar en la bitácora los correos enviados desde Donnie
-- =============================================================================
-- Requiere haber aplicado antes fase-arco-migracion.sql. Es ADITIVA e idempotente:
--   * permite el tipo de evento 'correo' en arco_request_events y sube el límite de «detail» a 8000 caracteres
--     (el cuerpo de una respuesta puede ser largo y sirve como evidencia de lo que se comunicó);
--   * crea arco_log_email(): la ruta de Donnie /api/arco/send-reply la llama, con la sesión del usuario, para dejar
--     constancia de cada correo enviado (o no enviado) al solicitante;
--   * vuelve a crear arco_anonymize() para que también borre el texto de esos correos al anonimizar.
-- No guarda ni envía nada por sí misma: el envío lo hace el Apps Script de Google (clave compartida con el servidor de Donnie).
-- Sin barras invertidas a propósito (se pega en el SQL Editor y no deben alterarse).
-- Reversa: fase-arco-correo-reversa.sql.
-- =============================================================================

ALTER TABLE public.arco_request_events DROP CONSTRAINT IF EXISTS arco_events_kind_check;
ALTER TABLE public.arco_request_events ADD CONSTRAINT arco_events_kind_check
  CHECK (kind IN ('recibida','estatus','nota','asignacion','identidad','ampliacion','respuesta','aviso','anonimizada','correo'));

ALTER TABLE public.arco_request_events DROP CONSTRAINT IF EXISTS arco_events_detail_check;
ALTER TABLE public.arco_request_events ADD CONSTRAINT arco_events_detail_check
  CHECK (detail IS NULL OR char_length(detail) <= 8000);

-- Constancia de un correo al solicitante. p_ok = true si el Apps Script confirmó el envío; false si falló (p_note = motivo breve).
CREATE OR REPLACE FUNCTION public.arco_log_email(p_id uuid, p_ok boolean, p_subject text, p_body text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.arco_requests%ROWTYPE;
BEGIN
  r := public.arco_lock_request(p_id);
  IF r.anonymized_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'solicitud_anonimizada'); END IF;
  IF p_subject IS NULL OR btrim(p_subject) = '' OR p_body IS NULL OR btrim(p_body) = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'correo_vacio'); END IF;
  IF char_length(p_subject) > 200 OR char_length(p_body) > 6000 OR (p_note IS NOT NULL AND char_length(p_note) > 300) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'texto_muy_largo');
  END IF;
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail)
    VALUES (p_id, auth.uid(), 'correo',
            CASE WHEN p_ok THEN 'Correo enviado al solicitante' ELSE 'Correo NO enviado' || coalesce(': ' || nullif(btrim(p_note), ''), '') END
            || chr(10) || 'Asunto: ' || btrim(p_subject) || chr(10) || chr(10) || btrim(p_body));
  UPDATE public.arco_requests SET updated_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $$;

-- arco_anonymize: igual que antes, pero ahora también borra el detalle de los eventos 'correo'.
CREATE OR REPLACE FUNCTION public.arco_anonymize(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.arco_requests%ROWTYPE;
BEGIN
  r := public.arco_lock_request(p_id);
  IF r.status NOT IN ('respondida','negada') THEN RETURN jsonb_build_object('ok', false, 'error', 'solo_cerradas'); END IF;
  IF r.anonymized_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'ya_anonimizada', true); END IF;
  UPDATE public.arco_requests
     SET applicant_name = '(anonimizado)', applicant_email = '(anonimizado)', applicant_phone = NULL, data_subject_name = NULL, description = NULL,
         resolution_notes = NULL, extension_reason = NULL, origin = NULL, anonymized_at = now(), updated_at = now()
   WHERE id = p_id;
  UPDATE public.arco_request_events SET detail = NULL WHERE request_id = p_id AND kind IN ('estatus','nota','identidad','ampliacion','respuesta','asignacion','correo');
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail) VALUES (p_id, auth.uid(), 'anonimizada', 'Datos personales eliminados');
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION public.arco_log_email(uuid, boolean, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.arco_log_email(uuid, boolean, text, text, text) TO authenticated;
-- arco_anonymize conserva sus permisos (CREATE OR REPLACE no los cambia); se reafirman por seguridad:
REVOKE ALL ON FUNCTION public.arco_anonymize(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.arco_anonymize(uuid) TO authenticated;
