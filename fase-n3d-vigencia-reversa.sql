-- =============================================================================
-- VIGENCIA, ENLACE ESTABLE Y PRIVACIDAD DEL NOMBRE — REVERSA
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-idioma-migracion.sql. Generado por N3-C3-local/vigencia/sql/generar_sql_vigencia.cjs.
-- Devuelve el estado anterior: quita el disparador de vigencia, restaura accept_quote_by_token y la regla de la evidencia (nombre obligatorio).
-- ATENCIÓN: si ya existen aceptaciones SIN nombre (hechas con esta migración) la regla anterior no se puede restablecer sin alterar evidencia:
-- la reversa se DETIENE y lo avisa (no borra ni inventa nombres).
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $r$
BEGIN
  IF EXISTS (SELECT 1 FROM public.quote_acceptance_events WHERE accepted_by_name IS NULL) THEN
    RAISE EXCEPTION 'REVERSA DETENIDA: existen aceptaciones sin nombre (por diseño). Restablecer la regla anterior exigiría inventar o alterar evidencia. Decide antes cómo tratarlas.';
  END IF;
END
$r$;
DROP TRIGGER IF EXISTS trg_quote_validity_publication_gate ON public.quotes;
DROP FUNCTION IF EXISTS public.quote_validity_publication_gate();
ALTER TABLE public.quote_acceptance_events DROP CONSTRAINT quote_acceptance_events_acceptance_ck;
ALTER TABLE public.quote_acceptance_events ADD CONSTRAINT quote_acceptance_events_acceptance_ck CHECK (COALESCE(((consent IS TRUE) AND (accepted_by_name IS NOT NULL) AND ((char_length(accepted_by_name) >= 2) AND (char_length(accepted_by_name) <= 120)) AND (accepted_by_name = btrim(accepted_by_name)) AND (consent_version IS NOT NULL) AND (content_revision IS NOT NULL) AND (pdf_storage_path IS NOT NULL) AND (snapshot_sha256 ~ '^[0-9a-f]{64}$'::text) AND (method = 'qr_publico'::text) AND (ip_address IS NULL) AND (user_agent IS NULL)), false));
CREATE OR REPLACE FUNCTION public.accept_quote_by_token(p_token text, p_revision uuid, p_name text, p_consent boolean, p_consent_version smallint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $fn$
DECLARE
  v_want   smallint;                              -- [IDIOMA] versión del consentimiento que corresponde al idioma del documento (1 = español, 2 = inglés)
  v_name   text;
  v_qid    uuid;
  v_q      public.quotes%ROWTYPE;
  v_t      public.quote_acceptance_tokens%ROWTYPE;
  v_ev     public.quote_acceptance_events%ROWTYPE;
  v_has_ev boolean;
  v_div    text;
  v_core   jsonb;
  v_sha    text;
  v_now    timestamptz;
BEGIN
  -- 1) forma del token (sin tocar tablas)
  IF p_token IS NULL OR length(p_token) <> 64 OR p_token !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('status', 'invalid'); END IF;

  -- 2) entradas (no dependen del estado; nombre normalizado y sin caracteres de control ni invisibles)
  IF p_revision IS NULL THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'revision'); END IF;
  IF p_consent IS DISTINCT FROM true THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'consent'); END IF;
  IF p_consent_version IS NULL OR p_consent_version NOT IN (1, 2) THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'consent_version'); END IF;
  IF p_name IS NULL OR p_name ~ '[\u0001-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]' THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'name'); END IF;
  v_name := btrim(regexp_replace(p_name, '[ \u00a0]+', ' ', 'g'));
  IF char_length(v_name) < 2 OR char_length(v_name) > 120 THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'name'); END IF;

  -- 3) orden de bloqueos Q → T → núcleo. Lectura sin bloqueo del quote_id; luego Q; luego T; se reconfirma.
  SELECT t.quote_id INTO v_qid FROM public.quote_acceptance_tokens t WHERE t.token = p_token AND t.status = 'active';   -- [PT]
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  SELECT * INTO v_q FROM public.quotes WHERE id = v_qid FOR UPDATE;               -- Q
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid'); END IF;       -- eliminada mientras esperábamos
  SELECT * INTO v_t FROM public.quote_acceptance_tokens WHERE token = p_token AND status = 'active' FOR UPDATE;   -- T  [PT] revocado mientras esperábamos => invalid
  IF NOT FOUND OR v_t.quote_id <> v_q.id THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  IF v_q.status <> 'cotizacion' THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  v_now := clock_timestamp();     -- reloj REAL, tomado con Q y T ya bloqueadas: ni una transacción antigua ni la espera por bloqueos adelantan o atrasan la decisión

  SELECT e.* INTO v_ev FROM public.quote_acceptance_events e WHERE e.quote_id = v_q.id;
  v_has_ev := FOUND;

  -- 4) estados terminales (no consumen el token ni crean nada)
  IF v_q.lifecycle_status = 'cancelado' THEN RETURN jsonb_build_object('status', 'cancelled'); END IF;
  IF v_q.lifecycle_status = 'contratado' THEN
    IF v_has_ev THEN
      -- Idempotente: informa SIEMPRE la revisión REGISTRADA en el evento (nunca la solicitada) y si la solicitada coincide con ella.
      RETURN jsonb_build_object('status', 'already_accepted', 'accepted_at', v_ev.accepted_at, 'revision_code', left(v_ev.content_revision::text, 8),
                                'requested_revision_matches', v_ev.content_revision = p_revision);
    END IF;
    RETURN jsonb_build_object('status', 'contracted');
  END IF;
  IF v_q.lifecycle_status IS DISTINCT FROM 'cotizacion' THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  IF v_has_ev THEN RETURN jsonb_build_object('status', 'unavailable', 'server_only', jsonb_build_object('reason', 'event_without_contract')); END IF;
  IF v_q.content_revision IS NULL THEN RETURN jsonb_build_object('status', 'unpublished'); END IF;
  IF v_q.valid_until IS NOT NULL AND NOT public.quote_acceptance_is_open(v_q.valid_until, v_now) THEN
    RETURN jsonb_build_object('status', 'expired', 'valid_until', v_q.valid_until);
  END IF;
  v_div := public.quote_publication_divergence(v_q.id);
  IF v_div IS NOT NULL THEN RETURN jsonb_build_object('status', 'unavailable', 'server_only', jsonb_build_object('reason', v_div)); END IF;
  IF v_q.content_revision <> p_revision THEN
    RETURN jsonb_build_object('status', 'quote_changed', 'revision', v_q.content_revision, 'revision_code', left(v_q.content_revision::text, 8));
  END IF;
  -- [IDIOMA] el consentimiento debe ser el del idioma del documento publicado: nunca se acepta un texto en español sobre un documento en inglés.
  v_want := CASE WHEN (v_q.published_snapshot ->> 'snapshot_version') = '3' THEN 2 ELSE 1 END;
  IF p_consent_version <> v_want THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'consent_version'); END IF;

  -- 5) aceptar: núcleo (F → recibo, servicio, auditoría) → evento → token usado. Todo en esta transacción.
  v_core := public._contract_quote_core(v_q.id, v_q.pdf_storage_path, NULL, 'qr_publico');
  IF (v_core ->> 'already_contracted') IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'La aceptación de % no pudo contratar (el núcleo respondió %)', v_q.folio, v_core USING ERRCODE = 'AQ010';
  END IF;
  v_sha := encode(sha256(convert_to(v_q.published_snapshot::text, 'UTF8')), 'hex');
  INSERT INTO public.quote_acceptance_events (quote_id, token_id, folio, client_name, accepted_by_name, consent, consent_version, content_revision, pdf_storage_path, snapshot_sha256, method, accepted_at, consent_lang, consent_text)
  VALUES (v_q.id, v_t.id, v_q.folio, COALESCE(v_q.client_name, ''), v_name, true, v_want, v_q.content_revision, v_q.pdf_storage_path, v_sha, 'qr_publico', v_now,
          CASE v_want WHEN 2 THEN 'en' ELSE 'es' END, public.quote_consent_text(v_want))
  RETURNING * INTO v_ev;       -- accepted_at = reloj del servidor; ningún parámetro del llamador puede fijarlo
  UPDATE public.quote_acceptance_tokens SET used_at = v_now WHERE id = v_t.id;

  RETURN jsonb_build_object('status', 'accepted', 'accepted_at', v_ev.accepted_at, 'revision_code', left(v_ev.content_revision::text, 8),
                            'server_only', jsonb_build_object('receipt_folio', v_core ->> 'receipt_folio', 'created_service', (v_core ->> 'created_service')::boolean));
END
$fn$;
COMMENT ON FUNCTION public.accept_quote_by_token(text,uuid,text,boolean,smallint) IS 'doneware:n3c3-idioma:v1 · aceptación pública; consentimiento por idioma y texto exacto en el evento';

DO $post$
BEGIN
  IF md5(replace((SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.accept_quote_by_token(text,uuid,text,boolean,smallint)')), E'\r', '')) <> '5b997e9b50396aba904dd276d1281ecd' THEN
    RAISE EXCEPTION 'POST: accept_quote_by_token no volvió a la versión anterior';
  END IF;
  IF to_regprocedure('public.quote_validity_publication_gate()') IS NOT NULL THEN RAISE EXCEPTION 'POST: sigue existiendo el disparador de vigencia'; END IF;
END
$post$;
COMMIT;

-- =============================================================================
