-- =============================================================================
-- VIGENCIA, ENLACE ESTABLE Y PRIVACIDAD DEL NOMBRE — MIGRACIÓN
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-idioma-migracion.sql. Generado por N3-C3-local/vigencia/sql/generar_sql_vigencia.cjs.
-- Qué hace (una sola transacción; si una comprobación falla no cambia nada):
--   1) Disparador quote_validity_publication_gate: rechaza (PB040) PUBLICAR una revisión cuya vigencia (valid_until) ya pasó en Ciudad de México.
--      Así una renovación o edición solo «se activa» con una vigencia confirmada y vigente; ni siquiera un cliente alterado puede publicar una oferta ya vencida.
--   2) accept_quote_by_token ya NO guarda el nombre que se escribe en la pantalla pública (p_name se ignora): quote_acceptance_events.accepted_by_name
--      queda NULL en aceptaciones nuevas. La regla CHECK de la tabla permite ese NULL; el resto de la evidencia (consentimiento, versión, idioma,
--      texto exacto, fecha, método, revisión y hash) sigue siendo obligatoria. Los eventos anteriores NO se modifican.
-- No toca: la regla de vencimiento (quote_acceptance_expires_at / quote_acceptance_is_open: vence a las 00:00 de Ciudad de México del día siguiente a valid_until),
--   el token, la contratación, Storage, políticas, servicios ni borradores. La renovación usa la publicación de siempre (misma fila, mismo folio, mismo token).
-- Orden: aplicar y verificar ANTES de desplegar el código.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A. PRECONDICIONES
DO $pre$
DECLARE
  v_oid oid;
  v_md5 text;
  v_def text;
BEGIN
  IF current_setting('server_version_num')::int < 150000 THEN RAISE EXCEPTION 'PRECONDICION: se requiere PostgreSQL >= 15'; END IF;
  v_oid := to_regprocedure('public.accept_quote_by_token(text,uuid,text,boolean,smallint)');
  IF v_oid IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta accept_quote_by_token (aplica antes fase-n3c3-idioma-migracion.sql)'; END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 NOT IN ('5b997e9b50396aba904dd276d1281ecd', '1fb07a40d7f1d12278e6a35d1568556f') THEN RAISE EXCEPTION 'PRECONDICION: accept_quote_by_token no es la versión esperada (md5 %). Revisar antes de continuar', v_md5; END IF;
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint WHERE conrelid = 'public.quote_acceptance_events'::regclass AND conname = 'quote_acceptance_events_acceptance_ck';
  IF v_def IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta quote_acceptance_events_acceptance_ck'; END IF;
  IF v_def NOT LIKE '%accepted_by_name IS NOT NULL%' AND v_def NOT LIKE '%accepted_by_name IS NULL%' THEN RAISE EXCEPTION 'PRECONDICION: la regla de la evidencia no es la esperada'; END IF;
  IF to_regprocedure('public.quote_validity_publication_gate()') IS NOT NULL
     AND coalesce(obj_description(to_regprocedure('public.quote_validity_publication_gate()'), 'pg_proc'), '') NOT LIKE 'doneware:n3d-vigencia:v1%' THEN
    RAISE EXCEPTION 'PRECONDICION: ya existe quote_validity_publication_gate y no pertenece a esta migración';
  END IF;
END
$pre$;

-- Foto de la evidencia existente (para comprobar al final que NO cambió ni un evento).
CREATE TEMP TABLE n3d_eventos_antes ON COMMIT DROP AS
  SELECT count(*) AS n, md5(coalesce(string_agg(e::text, '|' ORDER BY e.id), '')) AS huella FROM public.quote_acceptance_events e;

-- B. Disparador: no se publica una revisión con la vigencia vencida
CREATE OR REPLACE FUNCTION public.quote_validity_publication_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  -- Solo cuando se PUBLICA una revisión nueva (la revisión cambia). Aceptar, cancelar, contratar y los demás cambios no pasan por aquí.
  IF NEW.content_revision IS NOT NULL AND NEW.content_revision IS DISTINCT FROM OLD.content_revision
     AND NEW.valid_until IS NOT NULL
     AND NEW.valid_until < (timezone('America/Mexico_City', clock_timestamp()))::date THEN
    RAISE EXCEPTION 'No se puede publicar una versión con la vigencia vencida (vencía el %). Confirma una nueva vigencia.', NEW.valid_until USING ERRCODE = 'PB040';
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION public.quote_validity_publication_gate() IS 'doneware:n3d-vigencia:v1 · rechaza publicar una revisión con la vigencia ya vencida (Ciudad de México)';
REVOKE ALL ON FUNCTION public.quote_validity_publication_gate() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_quote_validity_publication_gate ON public.quotes;
CREATE TRIGGER trg_quote_validity_publication_gate AFTER UPDATE ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.quote_validity_publication_gate();

-- C. La regla de la evidencia admite un nombre ausente (aceptaciones nuevas); sigue exigiendo todo lo demás
ALTER TABLE public.quote_acceptance_events DROP CONSTRAINT quote_acceptance_events_acceptance_ck;
ALTER TABLE public.quote_acceptance_events ADD CONSTRAINT quote_acceptance_events_acceptance_ck CHECK (COALESCE(((consent IS TRUE) AND (accepted_by_name IS NULL OR ((char_length(accepted_by_name) >= 2) AND (char_length(accepted_by_name) <= 120) AND (accepted_by_name = btrim(accepted_by_name)))) AND (consent_version IS NOT NULL) AND (content_revision IS NOT NULL) AND (pdf_storage_path IS NOT NULL) AND (snapshot_sha256 ~ '^[0-9a-f]{64}$'::text) AND (method = 'qr_publico'::text) AND (ip_address IS NULL) AND (user_agent IS NULL)), false));

-- D. accept_quote_by_token sin nombre
CREATE OR REPLACE FUNCTION public.accept_quote_by_token(p_token text, p_revision uuid, p_name text, p_consent boolean, p_consent_version smallint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $fn$
DECLARE
  v_want   smallint;                              -- [IDIOMA] versión del consentimiento que corresponde al idioma del documento (1 = español, 2 = inglés)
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
  -- [VIGENCIA/PRIVACIDAD] p_name se IGNORA por completo: el nombre que se escribe en la pantalla pública no se valida aquí, no se guarda y no se registra.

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
  VALUES (v_q.id, v_t.id, v_q.folio, COALESCE(v_q.client_name, ''), NULL, true, v_want, v_q.content_revision, v_q.pdf_storage_path, v_sha, 'qr_publico', v_now,
          CASE v_want WHEN 2 THEN 'en' ELSE 'es' END, public.quote_consent_text(v_want))
  RETURNING * INTO v_ev;       -- accepted_at = reloj del servidor; ningún parámetro del llamador puede fijarlo
  UPDATE public.quote_acceptance_tokens SET used_at = v_now WHERE id = v_t.id;

  RETURN jsonb_build_object('status', 'accepted', 'accepted_at', v_ev.accepted_at, 'revision_code', left(v_ev.content_revision::text, 8),
                            'server_only', jsonb_build_object('receipt_folio', v_core ->> 'receipt_folio', 'created_service', (v_core ->> 'created_service')::boolean));
END
$fn$;
COMMENT ON FUNCTION public.accept_quote_by_token(text,uuid,text,boolean,smallint) IS 'doneware:n3d-vigencia:v1 · aceptación pública; el nombre escrito en pantalla no se guarda; consentimiento por idioma y texto exacto en el evento';

-- E. POSTCONDICIONES
DO $post$
DECLARE
  v_antes record;
  v_ahora record;
BEGIN
  SELECT * INTO v_antes FROM n3d_eventos_antes;
  SELECT count(*) AS n, md5(coalesce(string_agg(e::text, '|' ORDER BY e.id), '')) AS huella INTO v_ahora FROM public.quote_acceptance_events e;
  IF v_antes.n <> v_ahora.n OR v_antes.huella <> v_ahora.huella THEN RAISE EXCEPTION 'POST: la evidencia de aceptaciones existente cambió'; END IF;
  IF NOT has_function_privilege('service_role', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'POST: privilegios inesperados en accept_quote_by_token';
  END IF;
  IF has_function_privilege('anon', 'public.quote_validity_publication_gate()', 'EXECUTE') OR has_function_privilege('authenticated', 'public.quote_validity_publication_gate()', 'EXECUTE') THEN
    RAISE EXCEPTION 'POST: la función del disparador quedó accesible para roles de aplicación';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND tgname = 'trg_quote_validity_publication_gate' AND tgenabled = 'O') THEN
    RAISE EXCEPTION 'POST: el disparador de vigencia no está habilitado';
  END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.accept_quote_by_token(text,uuid,text,boolean,smallint)')) ~ 'v_name' THEN
    RAISE EXCEPTION 'POST: accept_quote_by_token todavía maneja el nombre';
  END IF;
END
$post$;

COMMIT;

-- =============================================================================
