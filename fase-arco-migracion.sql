-- =============================================================================
-- SOLICITUDES ARCO (sitio DoneWare → Donnie) — MIGRACIÓN PROPUESTA
-- =============================================================================
--
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en Supabase. Se ejecutó únicamente en un Postgres local de laboratorio
-- (PGlite) con una réplica mínima de Supabase (roles anon/authenticated/service_role, auth.uid(), auth.role(), stub de
-- net.http_post). NO se ha probado contra el Supabase real ni contra pg_net real.
--
-- QUÉ HACE: recibe en la base de Donnie las solicitudes de derechos ARCO / revocación que envía el sitio público de
-- DoneWare (en lugar de guardarlas en una hoja de Google) y deja listo el módulo «Solicitudes ARCO» del CRM.
-- SOLO CREA objetos nuevos: 5 tablas (arco_requests, arco_request_events, arco_settings, arco_counters,
-- arco_non_working_days), funciones arco_* y un trigger sobre arco_requests. No toca quotes, clients ni ningún objeto existente.
-- Reversa: fase-arco-reversa.sql. Verificación (solo lectura): fase-arco-verificacion.sql.
--
-- MODELO DE PERMISOS
--   * anon (el sitio público con la clave pública del proyecto): SOLO puede ejecutar arco_submit(jsonb). Ninguna tabla.
--   * authenticated (el equipo de Donnie): SELECT sobre arco_requests y arco_request_events (RLS); TODA modificación pasa
--     por funciones SECURITY DEFINER (arco_set_status, arco_respond, arco_add_note, arco_assign, arco_set_identity,
--     arco_extend, arco_anonymize, arco_set_default_assignee) que validan y dejan bitácora en arco_request_events.
--   * arco_settings, arco_counters y arco_non_working_days: sin acceso directo para anon/authenticated.
--   * Las funciones son SECURITY DEFINER con search_path fijo y comprueban auth.uid() DENTRO (la RLS no protege a una
--     función definer). EXECUTE revocado a PUBLIC; arco_submit se concede además a anon.
--
-- PRIVACIDAD (consistente con el aviso de privacidad del sitio)
--   * Solo se guardan los datos del trámite. NO se guardan identificaciones ni archivos: se piden por correo y se eliminan
--     al concluir la verificación; aquí solo queda una constancia (arco_requests.identity_verified_at/by).
--   * El correo de aviso (pg_net → Apps Script) lleva folio, derechos y fecha límite; NO lleva nombre, correo ni teléfono.
--   * arco_anonymize() borra los datos personales de una solicitud CERRADA (retención).
--
-- PLAZOS (LFPDPPP 2025, art. 31): respuesta 20 días hábiles desde la recepción (el día de recepción no cuenta), ampliable UNA vez
-- por un periodo igual (40 en total); ejecución 15 días hábiles tras comunicar la respuesta. Días hábiles = lunes a viernes
-- menos los de arco_non_working_days (vacía: el equipo agrega los festivos oficiales). Zona horaria: America/Cancun.
--
-- DESPUÉS DE APLICAR (una sola vez, ver ARCO-DONNIE-LEEME.md): configurar arco_settings (app_url, notify_url, default_assignee).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tablas
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.arco_settings (
  id               integer     PRIMARY KEY CHECK (id = 1),
  default_assignee uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  notify_url       text,        -- URL /exec del Apps Script que envía el correo de aviso. Vacío = sin correo.
  app_url          text,        -- URL pública de Donnie (sin «/» final), para el enlace del correo.
  updated_at       timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.arco_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.arco_non_working_days (
  day  date PRIMARY KEY,
  note text
);

CREATE TABLE IF NOT EXISTS public.arco_counters (
  year     integer PRIMARY KEY,
  last_seq integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.arco_requests (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  folio                text        NOT NULL UNIQUE,
  client_request_id    text        UNIQUE,
  status               text        NOT NULL DEFAULT 'nueva',
  capacity             text        NOT NULL,
  applicant_name       text        NOT NULL,
  applicant_email      text        NOT NULL,
  applicant_phone      text,
  data_subject_name    text,
  rights               text[]      NOT NULL,
  access_all           boolean     NOT NULL DEFAULT false,
  description          text,
  lang                 text        NOT NULL DEFAULT 'es',
  origin               text,
  notice_version       text,
  received_at          timestamptz NOT NULL DEFAULT now(),
  respond_due_on       date        NOT NULL,
  extended             boolean     NOT NULL DEFAULT false,
  extension_reason     text,
  extended_due_on      date,
  identity_verified_at timestamptz,
  identity_verified_by uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  responded_at         timestamptz,
  resolution           text,
  resolution_notes     text,
  execute_due_on       date,
  assigned_to          uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  anonymized_at        timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT arco_requests_status_check     CHECK (status IN ('nueva','identidad_solicitada','en_tramite','respondida','negada')),
  CONSTRAINT arco_requests_capacity_check   CHECK (capacity IN ('titular','representante')),
  CONSTRAINT arco_requests_lang_check       CHECK (lang IN ('es','en')),
  CONSTRAINT arco_requests_resolution_check CHECK (resolution IS NULL OR resolution IN ('total','parcial','negada')),
  CONSTRAINT arco_requests_rights_check     CHECK (cardinality(rights) BETWEEN 1 AND 5
                                                   AND rights <@ ARRAY['Acceso','Rectificación','Cancelación','Oposición','Revocación del consentimiento']::text[]),
  CONSTRAINT arco_requests_extension_check  CHECK ((extended AND extended_due_on IS NOT NULL) OR (NOT extended AND extended_due_on IS NULL)),
  CONSTRAINT arco_requests_closed_check     CHECK ((status IN ('respondida','negada')) = (responded_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS arco_requests_open_due_idx   ON public.arco_requests (status, respond_due_on);
CREATE INDEX IF NOT EXISTS arco_requests_assigned_idx   ON public.arco_requests (assigned_to);
CREATE INDEX IF NOT EXISTS arco_requests_received_idx   ON public.arco_requests (received_at DESC);

CREATE TABLE IF NOT EXISTS public.arco_request_events (
  id         bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid        NOT NULL REFERENCES public.arco_requests(id) ON DELETE CASCADE,
  at         timestamptz NOT NULL DEFAULT now(),
  actor      uuid        REFERENCES auth.users(id) ON DELETE SET NULL,   -- NULL = el sistema / la persona solicitante
  kind       text        NOT NULL,
  detail     text,
  CONSTRAINT arco_events_kind_check   CHECK (kind IN ('recibida','estatus','nota','asignacion','identidad','ampliacion','respuesta','aviso','anonimizada')),
  CONSTRAINT arco_events_detail_check CHECK (detail IS NULL OR char_length(detail) <= 2000)
);
CREATE INDEX IF NOT EXISTS arco_events_request_idx ON public.arco_request_events (request_id, at);

-- -----------------------------------------------------------------------------
-- 2. Permisos de tablas y RLS (todo por funciones; solo lectura para el equipo)
-- -----------------------------------------------------------------------------
ALTER TABLE public.arco_requests          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.arco_request_events    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.arco_settings          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.arco_counters          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.arco_non_working_days  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.arco_requests, public.arco_request_events, public.arco_settings, public.arco_counters, public.arco_non_working_days
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.arco_requests, public.arco_request_events TO authenticated;

DROP POLICY IF EXISTS arco_requests_select ON public.arco_requests;
CREATE POLICY arco_requests_select ON public.arco_requests FOR SELECT TO authenticated USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS arco_events_select ON public.arco_request_events;
CREATE POLICY arco_events_select ON public.arco_request_events FOR SELECT TO authenticated USING (auth.role() = 'authenticated');

-- -----------------------------------------------------------------------------
-- 3. Días hábiles
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.arco_today() RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$ SELECT (now() AT TIME ZONE 'America/Cancun')::date $$;

CREATE OR REPLACE FUNCTION public.arco_is_business_day(p_day date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$ SELECT extract(isodow FROM p_day) < 6 AND NOT EXISTS (SELECT 1 FROM public.arco_non_working_days n WHERE n.day = p_day) $$;

-- Suma p_n días hábiles a p_from (el día de partida no cuenta: el primer día hábil es el siguiente).
CREATE OR REPLACE FUNCTION public.arco_add_business_days(p_from date, p_n integer) RETURNS date
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public
AS $$
DECLARE d date := p_from; n integer := 0;
BEGIN
  IF p_n < 0 OR p_n > 400 THEN RAISE EXCEPTION 'arco_add_business_days: p_n fuera de rango'; END IF;
  WHILE n < p_n LOOP
    d := d + 1;
    IF public.arco_is_business_day(d) THEN n := n + 1; END IF;
  END LOOP;
  RETURN d;
END $$;

-- -----------------------------------------------------------------------------
-- 4. Recepción pública (anon): arco_submit
-- -----------------------------------------------------------------------------
-- Entrada (jsonb): idEnvio, nombre, correo, telefono, calidad ('titular'|'representante'), titular, derechos (arreglo),
--                  accesoTotal, descripcion, idioma, origen, avisoVersion, web (señuelo antibots).
-- Salida: {ok:true, folio, recibido, duplicado} | {ok:false, error:<código>}. Nunca lanza el texto de un error interno al cliente.
CREATE OR REPLACE FUNCTION public.arco_submit(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_name   text; v_email text; v_phone text; v_cap text; v_subject text; v_desc text; v_lang text; v_origin text; v_notice text; v_cid text;
  v_rights text[]; v_all boolean; v_year integer; v_seq integer; v_folio text; v_id uuid; v_recv timestamptz; v_due date; v_assignee uuid;
  v_ex public.arco_requests%ROWTYPE;
  v_allowed constant text[] := ARRAY['Acceso','Rectificación','Cancelación','Oposición','Revocación del consentimiento'];
BEGIN
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN RETURN jsonb_build_object('ok', false, 'error', 'datos_no_validos'); END IF;
  -- señuelo antibots: éxito aparente, no se guarda nada
  IF coalesce(btrim(p_payload ->> 'web'), '') <> '' THEN RETURN jsonb_build_object('ok', true, 'folio', '-', 'recibido', now()); END IF;

  v_name    := btrim(coalesce(p_payload ->> 'nombre', ''));
  v_email   := lower(btrim(coalesce(p_payload ->> 'correo', '')));
  v_phone   := nullif(left(btrim(coalesce(p_payload ->> 'telefono', '')), 40), '');
  v_subject := nullif(left(btrim(coalesce(p_payload ->> 'titular', '')), 120), '');
  v_desc    := nullif(left(btrim(coalesce(p_payload ->> 'descripcion', '')), 1200), '');
  v_origin  := nullif(left(btrim(coalesce(p_payload ->> 'origen', '')), 300), '');
  v_notice  := nullif(left(btrim(coalesce(p_payload ->> 'avisoVersion', '')), 20), '');
  v_cid     := nullif(left(btrim(coalesce(p_payload ->> 'idEnvio', '')), 60), '');
  v_lang    := CASE WHEN p_payload ->> 'idioma' = 'en' THEN 'en' ELSE 'es' END;
  v_all     := coalesce(p_payload ->> 'accesoTotal', 'false') = 'true';
  v_cap     := CASE p_payload ->> 'calidad' WHEN 'representante' THEN 'representante' WHEN 'titular' THEN 'titular' ELSE NULL END;

  IF v_name = '' OR char_length(v_name) > 120 OR v_email = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'faltan_campos'); END IF;
  IF char_length(v_email) > 120 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]{2,}$' THEN RETURN jsonb_build_object('ok', false, 'error', 'correo_no_valido'); END IF;
  IF v_cap IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'falta_calidad'); END IF;
  IF v_cap = 'representante' AND v_subject IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'falta_nombre_titular'); END IF;
  IF v_cap = 'titular' THEN v_subject := NULL; END IF;

  IF jsonb_typeof(p_payload -> 'derechos') IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('ok', false, 'error', 'falta_derecho'); END IF;
  SELECT array_agg(DISTINCT x ORDER BY x) INTO v_rights FROM jsonb_array_elements_text(p_payload -> 'derechos') AS t(x) WHERE x = ANY (v_allowed);
  IF v_rights IS NULL OR cardinality(v_rights) = 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'falta_derecho'); END IF;
  -- La descripción de los datos no se exige cuando solo se pide ACCESO (LFPDPPP art. 28 fr. III)
  IF v_desc IS NULL AND NOT (cardinality(v_rights) = 1 AND v_rights[1] = 'Acceso') THEN RETURN jsonb_build_object('ok', false, 'error', 'falta_descripcion'); END IF;
  v_all := v_all AND 'Acceso' = ANY (v_rights);

  -- Reintento de un envío ya registrado: se devuelve el mismo acuse (antes del límite de frecuencia)
  IF v_cid IS NOT NULL THEN
    SELECT * INTO v_ex FROM public.arco_requests WHERE client_request_id = v_cid;
    IF FOUND THEN RETURN jsonb_build_object('ok', true, 'folio', v_ex.folio, 'recibido', v_ex.received_at, 'duplicado', true); END IF;
  END IF;

  -- Límite de frecuencia (anti-spam): por correo y global
  IF (SELECT count(*) FROM public.arco_requests WHERE lower(applicant_email) = v_email AND received_at > now() - interval '1 hour') >= 5
     OR (SELECT count(*) FROM public.arco_requests WHERE received_at > now() - interval '10 minutes') >= 30 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'demasiadas_solicitudes');
  END IF;

  v_year := extract(year FROM (now() AT TIME ZONE 'America/Cancun'))::integer;
  INSERT INTO public.arco_counters AS c (year, last_seq) VALUES (v_year, 1)
    ON CONFLICT (year) DO UPDATE SET last_seq = c.last_seq + 1 RETURNING c.last_seq INTO v_seq;
  v_folio := 'ARCO-' || v_year || '-' || lpad(v_seq::text, 4, '0');
  v_due := public.arco_add_business_days(public.arco_today(), 20);
  SELECT default_assignee INTO v_assignee FROM public.arco_settings WHERE id = 1;

  INSERT INTO public.arco_requests (folio, client_request_id, capacity, applicant_name, applicant_email, applicant_phone, data_subject_name,
                                    rights, access_all, description, lang, origin, notice_version, respond_due_on, assigned_to)
  VALUES (v_folio, v_cid, v_cap, v_name, v_email, v_phone, v_subject, v_rights, v_all, v_desc, v_lang, v_origin, v_notice, v_due, v_assignee)
  RETURNING id, received_at INTO v_id, v_recv;

  -- (la bitácora «recibida» y «aviso» la registra el trigger trg_arco_notify_new, en ese orden)
  RETURN jsonb_build_object('ok', true, 'folio', v_folio, 'recibido', v_recv, 'duplicado', false);
EXCEPTION
  WHEN unique_violation THEN
    -- carrera: otro envío con el mismo idEnvio se registró entre la consulta y el INSERT
    SELECT * INTO v_ex FROM public.arco_requests WHERE client_request_id = v_cid;
    IF FOUND THEN RETURN jsonb_build_object('ok', true, 'folio', v_ex.folio, 'recibido', v_ex.received_at, 'duplicado', true); END IF;
    RAISE LOG 'arco_submit unique_violation sin fila coincidente: %', SQLERRM;
    RETURN jsonb_build_object('ok', false, 'error', 'registro');
  WHEN OTHERS THEN
    RAISE LOG 'arco_submit error: % (%)', SQLERRM, SQLSTATE;
    RETURN jsonb_build_object('ok', false, 'error', 'registro');
END $$;

-- -----------------------------------------------------------------------------
-- 5. Bitácora inicial + aviso por correo (pg_net → Apps Script). Nunca bloquea ni revierte el registro; el aviso no lleva datos personales.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.arco_notify_new() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v_url text; v_app text; v_state text;
BEGIN
  BEGIN
    SELECT notify_url, app_url INTO v_url, v_app FROM public.arco_settings WHERE id = 1;
    IF coalesce(v_url, '') = '' THEN
      v_state := 'Sin correo de aviso configurado (arco_settings.notify_url vacío)';
    ELSIF to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN
      v_state := 'Correo no solicitado: la extensión pg_net no está disponible';
    ELSE
      EXECUTE 'SELECT net.http_post(url := $1, body := $2, headers := $3)'
        USING v_url,
              jsonb_build_object('accion', 'notificar_arco', 'folio', NEW.folio, 'derechos', array_to_string(NEW.rights, ', '),
                                 'calidad', NEW.capacity, 'limite', to_char(NEW.respond_due_on, 'YYYY-MM-DD'),
                                 'url', CASE WHEN coalesce(v_app, '') <> '' THEN v_app || '/arco/' || NEW.id ELSE '' END),
              '{"Content-Type":"application/json"}'::jsonb;
      v_state := 'Aviso por correo solicitado (el envío real lo hace el Apps Script; esto no confirma la entrega)';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'arco_notify_new: %', SQLERRM;
    v_state := 'Aviso por correo NO solicitado: error al encolarlo';
  END;
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail) VALUES (NEW.id, NULL, 'recibida', 'Solicitud recibida desde el sitio web');
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail) VALUES (NEW.id, NULL, 'aviso', v_state);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_arco_notify_new ON public.arco_requests;
CREATE TRIGGER trg_arco_notify_new AFTER INSERT ON public.arco_requests FOR EACH ROW EXECUTE FUNCTION public.arco_notify_new();

-- -----------------------------------------------------------------------------
-- 6. Gestión (authenticated): cada función exige sesión, valida y deja bitácora
-- -----------------------------------------------------------------------------
-- Helper interno: exige sesión y devuelve la solicitud bloqueada (FOR UPDATE).
CREATE OR REPLACE FUNCTION public.arco_lock_request(p_id uuid) RETURNS public.arco_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.arco_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado' USING ERRCODE = '28000'; END IF;
  SELECT * INTO r FROM public.arco_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Solicitud no encontrada' USING ERRCODE = 'P0002'; END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.arco_set_status(p_id uuid, p_status text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.arco_requests%ROWTYPE;
BEGIN
  r := public.arco_lock_request(p_id);
  IF p_status NOT IN ('nueva','identidad_solicitada','en_tramite') THEN RETURN jsonb_build_object('ok', false, 'error', 'estatus_no_valido'); END IF;
  IF r.status IN ('respondida','negada') OR r.anonymized_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'solicitud_cerrada'); END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 1500 THEN RETURN jsonb_build_object('ok', false, 'error', 'nota_muy_larga'); END IF;
  UPDATE public.arco_requests SET status = p_status, updated_at = now() WHERE id = p_id;
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail)
    VALUES (p_id, auth.uid(), 'estatus', r.status || ' → ' || p_status || coalesce(chr(10) || nullif(btrim(p_note), ''), ''));
  RETURN jsonb_build_object('ok', true);
END $$;

-- Cierra la solicitud con la determinación comunicada. Siempre exige explicar el motivo/resultado (LFPDPPP art. 33: la negativa, total o parcial, debe informar el motivo).
CREATE OR REPLACE FUNCTION public.arco_respond(p_id uuid, p_resolution text, p_notes text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.arco_requests%ROWTYPE; v_exec date;
BEGIN
  r := public.arco_lock_request(p_id);
  IF p_resolution NOT IN ('total','parcial','negada') THEN RETURN jsonb_build_object('ok', false, 'error', 'resolucion_no_valida'); END IF;
  IF p_notes IS NULL OR char_length(btrim(p_notes)) < 10 THEN RETURN jsonb_build_object('ok', false, 'error', 'falta_motivo'); END IF;
  IF char_length(p_notes) > 1500 THEN RETURN jsonb_build_object('ok', false, 'error', 'nota_muy_larga'); END IF;
  IF r.status IN ('respondida','negada') OR r.anonymized_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'solicitud_cerrada'); END IF;
  v_exec := CASE WHEN p_resolution = 'negada' THEN NULL ELSE public.arco_add_business_days(public.arco_today(), 15) END;
  UPDATE public.arco_requests
     SET status = CASE WHEN p_resolution = 'negada' THEN 'negada' ELSE 'respondida' END, resolution = p_resolution, resolution_notes = btrim(p_notes),
         responded_at = now(), execute_due_on = v_exec, updated_at = now()
   WHERE id = p_id;
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail)
    VALUES (p_id, auth.uid(), 'respuesta', 'Resolución: ' || p_resolution || chr(10) || btrim(p_notes));
  RETURN jsonb_build_object('ok', true, 'execute_due_on', v_exec);
END $$;

CREATE OR REPLACE FUNCTION public.arco_add_note(p_id uuid, p_text text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.arco_requests%ROWTYPE;
BEGIN
  r := public.arco_lock_request(p_id);
  IF p_text IS NULL OR btrim(p_text) = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'nota_vacia'); END IF;
  IF char_length(p_text) > 1500 THEN RETURN jsonb_build_object('ok', false, 'error', 'nota_muy_larga'); END IF;
  IF r.anonymized_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'solicitud_anonimizada'); END IF;
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail) VALUES (p_id, auth.uid(), 'nota', btrim(p_text));
  UPDATE public.arco_requests SET updated_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.arco_assign(p_id uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.arco_requests%ROWTYPE; v_email text;
BEGIN
  r := public.arco_lock_request(p_id);
  IF p_user IS NOT NULL THEN
    SELECT email INTO v_email FROM auth.users WHERE id = p_user;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'usuario_no_existe'); END IF;
  END IF;
  UPDATE public.arco_requests SET assigned_to = p_user, updated_at = now() WHERE id = p_id;
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail)
    VALUES (p_id, auth.uid(), 'asignacion', CASE WHEN p_user IS NULL THEN 'Sin responsable' ELSE 'Asignada a ' || coalesce(v_email, p_user::text) END);
  RETURN jsonb_build_object('ok', true);
END $$;

-- Constancia de verificación de identidad/representación (NO guarda documentos).
CREATE OR REPLACE FUNCTION public.arco_set_identity(p_id uuid, p_verified boolean, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.arco_requests%ROWTYPE;
BEGIN
  r := public.arco_lock_request(p_id);
  IF r.anonymized_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'solicitud_anonimizada'); END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 1500 THEN RETURN jsonb_build_object('ok', false, 'error', 'nota_muy_larga'); END IF;
  UPDATE public.arco_requests
     SET identity_verified_at = CASE WHEN p_verified THEN now() ELSE NULL END, identity_verified_by = CASE WHEN p_verified THEN auth.uid() ELSE NULL END, updated_at = now()
   WHERE id = p_id;
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail)
    VALUES (p_id, auth.uid(), 'identidad', CASE WHEN p_verified THEN 'Identidad / representación verificada' ELSE 'Verificación retirada' END || coalesce(chr(10) || nullif(btrim(p_note), ''), ''));
  RETURN jsonb_build_object('ok', true);
END $$;

-- Ampliación UNA sola vez, por un periodo igual (LFPDPPP art. 31): el plazo de respuesta pasa a 40 días hábiles desde la recepción. Exige justificación.
CREATE OR REPLACE FUNCTION public.arco_extend(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE r public.arco_requests%ROWTYPE; v_new date;
BEGIN
  r := public.arco_lock_request(p_id);
  IF r.status IN ('respondida','negada') OR r.anonymized_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'solicitud_cerrada'); END IF;
  IF r.extended THEN RETURN jsonb_build_object('ok', false, 'error', 'ya_ampliada'); END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 10 THEN RETURN jsonb_build_object('ok', false, 'error', 'falta_justificacion'); END IF;
  IF char_length(p_reason) > 1500 THEN RETURN jsonb_build_object('ok', false, 'error', 'nota_muy_larga'); END IF;
  v_new := public.arco_add_business_days((r.received_at AT TIME ZONE 'America/Cancun')::date, 40);
  UPDATE public.arco_requests SET extended = true, extension_reason = btrim(p_reason), extended_due_on = v_new, updated_at = now() WHERE id = p_id;
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail)
    VALUES (p_id, auth.uid(), 'ampliacion', 'Plazo ampliado hasta ' || to_char(v_new, 'YYYY-MM-DD') || chr(10) || btrim(p_reason));
  RETURN jsonb_build_object('ok', true, 'extended_due_on', v_new);
END $$;

-- Retención: borra los datos personales de una solicitud CERRADA (queda folio, derechos, fechas y resolución como evidencia mínima).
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
  UPDATE public.arco_request_events SET detail = NULL WHERE request_id = p_id AND kind IN ('estatus','nota','identidad','ampliacion','respuesta','asignacion');
  INSERT INTO public.arco_request_events (request_id, actor, kind, detail) VALUES (p_id, auth.uid(), 'anonimizada', 'Datos personales eliminados');
  RETURN jsonb_build_object('ok', true);
END $$;

-- Usuarios del equipo asignables (id + correo).
CREATE OR REPLACE FUNCTION public.arco_assignable_users() RETURNS TABLE (id uuid, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado' USING ERRCODE = '28000'; END IF;
  RETURN QUERY SELECT u.id, u.email::text FROM auth.users u WHERE u.email IS NOT NULL ORDER BY u.email;
END $$;

-- Responsable por defecto de las solicitudes nuevas.
CREATE OR REPLACE FUNCTION public.arco_get_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado' USING ERRCODE = '28000'; END IF;
  SELECT default_assignee INTO v FROM public.arco_settings WHERE id = 1;
  RETURN jsonb_build_object('default_assignee', v);
END $$;

CREATE OR REPLACE FUNCTION public.arco_set_default_assignee(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado' USING ERRCODE = '28000'; END IF;
  IF p_user IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user) THEN RETURN jsonb_build_object('ok', false, 'error', 'usuario_no_existe'); END IF;
  UPDATE public.arco_settings SET default_assignee = p_user, updated_at = now() WHERE id = 1;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Contadores del distintivo del menú: solicitudes abiertas asignadas a quien consulta o sin asignar.
-- atencion = nuevas O vencidas (sin contar dos veces); nuevas = estatus «nueva»; vencidas = pasó la fecha límite vigente; por_vencer = vence en los próximos 7 días naturales (≈ 5 hábiles).
CREATE OR REPLACE FUNCTION public.arco_badge() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE v_today date := public.arco_today();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado' USING ERRCODE = '28000'; END IF;
  RETURN (SELECT jsonb_build_object(
            'atencion',   count(*) FILTER (WHERE status = 'nueva' OR coalesce(extended_due_on, respond_due_on) < v_today),
            'nuevas',     count(*) FILTER (WHERE status = 'nueva'),
            'vencidas',   count(*) FILTER (WHERE coalesce(extended_due_on, respond_due_on) < v_today),
            'por_vencer', count(*) FILTER (WHERE coalesce(extended_due_on, respond_due_on) BETWEEN v_today AND v_today + 7))
          FROM public.arco_requests
          WHERE status NOT IN ('respondida','negada') AND anonymized_at IS NULL AND (assigned_to IS NULL OR assigned_to = auth.uid()));
END $$;

-- -----------------------------------------------------------------------------
-- 7. EXECUTE: revocado a PUBLIC; arco_submit también a anon; el resto solo a authenticated
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.arco_today(), public.arco_is_business_day(date), public.arco_add_business_days(date, integer),
  public.arco_submit(jsonb), public.arco_notify_new(), public.arco_lock_request(uuid), public.arco_set_status(uuid, text, text),
  public.arco_respond(uuid, text, text), public.arco_add_note(uuid, text), public.arco_assign(uuid, uuid), public.arco_set_identity(uuid, boolean, text),
  public.arco_extend(uuid, text), public.arco_anonymize(uuid), public.arco_assignable_users(), public.arco_get_settings(),
  public.arco_set_default_assignee(uuid), public.arco_badge()
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.arco_submit(jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.arco_set_status(uuid, text, text), public.arco_respond(uuid, text, text), public.arco_add_note(uuid, text),
  public.arco_assign(uuid, uuid), public.arco_set_identity(uuid, boolean, text), public.arco_extend(uuid, text), public.arco_anonymize(uuid),
  public.arco_assignable_users(), public.arco_get_settings(), public.arco_set_default_assignee(uuid), public.arco_badge() TO authenticated;
-- arco_today / arco_is_business_day / arco_add_business_days / arco_notify_new / arco_lock_request: solo uso interno (sin EXECUTE para anon/authenticated).
