-- =============================================================================
-- N3-C.2 — BORRADORES DE COTIZACIÓN (migración propuesta)
-- =============================================================================
--
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Se ejecutó
-- únicamente en un Postgres local de laboratorio (PGlite = PostgreSQL en WASM)
-- con una réplica mínima de Supabase (roles anon/authenticated/service_role,
-- auth.uid(), privilegios por defecto) — ver N3-C2-local/lab-sql.
--
-- Este archivo SOLO CREA objetos nuevos: la tabla quote_drafts, 7 funciones quote_draft_*, la función quote_reserved_id_guard y UN trigger
-- (trg_quote_reserved_id_guard) sobre quotes (sección B.5: es lo ÚNICO que toca una tabla existente; no cambia filas, columnas, políticas, permisos ni otros triggers).
-- No altera clients ni ninguna función existente. Reversa:
-- fase-n3c2-borradores-reversa.sql. Verificación: fase-n3c2-borradores-verificacion.sql.
--
-- DECISIONES (confirmadas por el usuario)
--   * Tabla independiente; borradores PRIVADOS por usuario.
--   * Guardado explícito (sin autoguardado).
--   * Guardar un borrador NO consume folio ni crea cotización, cliente, PDF,
--     token o publicación: estas funciones solo tocan quote_drafts.
--   * Sin caducidad ni límite de cantidad; límite técnico de TAMAÑO por
--     borrador: 262144 bytes (256 KiB) de JSON (restricción de tabla + validación
--     en la función).
--
-- MODELO DE PERMISOS (tabla y funciones se separan a propósito)
--   TABLA   : RLS habilitado + política de dueño (user_id = auth.uid()) y
--             REVOKE de TODO privilegio a PUBLIC, anon y authenticated. Es decir,
--             ningún cliente de la API (anon/authenticated) puede leer ni escribir
--             la tabla directamente: solo a través de las funciones.
--             IMPORTANTE: RLS NO restringe a service_role ni a roles con BYPASSRLS
--             (p. ej. postgres): lo omiten. Lo que decide si service_role puede
--             tocar la tabla son los GRANT (por defecto Supabase concede ALL sobre
--             tablas nuevas de public a service_role). La aplicación no usa
--             service_role para borradores; si se quisiera impedirlo habría que
--             REVOCAR sus privilegios (no se hace aquí: se deja decidido y
--             documentado, ver verificación C.4).
--   FUNCIONES: SECURITY DEFINER con search_path fijo (convención del proyecto,
--             como contract_quote), dueño de la tabla, y comprobación EXPLÍCITA de
--             auth.uid() dentro de cada función (la política RLS no protege a una
--             función definer, porque su dueño la omite). EXECUTE: revocado a
--             PUBLIC y anon; concedido solo a authenticated.
--
-- IDEMPOTENCIA Y CONCURRENCIA (un upsert por sí solo NO basta)
--   * quote_draft_save recibe: id del borrador (lo genera el cliente), versión
--     esperada (0 = crear) y un id de solicitud (request_id) por intento.
--   * Serializa por borrador con pg_advisory_xact_lock + SELECT … FOR UPDATE.
--   * Respuesta perdida: reintentar con el MISMO request_id devuelve el resultado
--     ya aplicado (replay) sin incrementar la versión ni duplicar.
--   * Pestañas/dispositivos en conflicto: versión esperada distinta de la
--     vigente => code 'version_conflict' (no se pisa nada); resolverlo es una
--     acción explícita de la persona.
--   * Un solo borrador ABIERTO por cotización de origen (índice único parcial +
--     bloqueo por (usuario, origen)).
--   * Estado 'published' (lápida): tras publicar, el borrador se marca publicado
--     ANTES de eliminarlo; si la eliminación falla, reanudarlo queda bloqueado
--     (already_published) y no puede originar otra cotización.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- B.1 Tabla
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quote_drafts (
  id                    uuid        PRIMARY KEY,
  user_id               uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  quote_type            text,
  client_name           text,
  source_quote_id       uuid        REFERENCES public.quotes(id) ON DELETE CASCADE,
  base_content_revision uuid,
  payload               jsonb       NOT NULL,
  schema_version        integer     NOT NULL DEFAULT 1,
  version               integer     NOT NULL DEFAULT 1,
  last_request_id       uuid,
  status                text        NOT NULL DEFAULT 'open',
  linked_quote_id       uuid, -- id de la cotización RESERVADA para este borrador (ver quote_draft_reserve_quote). SIN FK a propósito: se reserva ANTES de que exista la fila en quotes
  published_quote_id    uuid        REFERENCES public.quotes(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quote_drafts_quote_type_check  CHECK (quote_type IS NULL OR quote_type IN ('instalacion','servicio','venta')),
  CONSTRAINT quote_drafts_status_check      CHECK (status IN ('open','published')),
  CONSTRAINT quote_drafts_version_check     CHECK (version >= 1),
  CONSTRAINT quote_drafts_payload_object    CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT quote_drafts_payload_size      CHECK (octet_length(payload::text) <= 262144),
  CONSTRAINT quote_drafts_client_name_len   CHECK (client_name IS NULL OR char_length(client_name) <= 200)
);

COMMENT ON TABLE public.quote_drafts IS
  'N3-C.2 borradores de cotización: privados por usuario; solo accesibles mediante las funciones quote_draft_*; no consumen folio ni crean cotización/PDF/token.';

CREATE INDEX IF NOT EXISTS quote_drafts_user_updated_idx
  ON public.quote_drafts (user_id, updated_at DESC, id DESC);

-- Un solo borrador ABIERTO por (usuario, cotización de origen). Los publicados (lápidas) no bloquean.
CREATE UNIQUE INDEX IF NOT EXISTS quote_drafts_one_open_per_source
  ON public.quote_drafts (user_id, source_quote_id)
  WHERE source_quote_id IS NOT NULL AND status = 'open';

-- Un id de cotización reservado pertenece a UN solo borrador (entre TODOS los usuarios): dos borradores no pueden reservar el mismo uuid. Lo garantiza la base aunque dos transacciones
-- compitan (la segunda espera a la primera y recibe unique_violation, que la función traduce a 'id_unavailable').
CREATE UNIQUE INDEX IF NOT EXISTS quote_drafts_reserved_quote_uk
  ON public.quote_drafts (linked_quote_id)
  WHERE linked_quote_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- B.2 Permisos de TABLA (separados de los de las funciones)
-- -----------------------------------------------------------------------------
ALTER TABLE public.quote_drafts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.quote_drafts FROM PUBLIC;
REVOKE ALL ON public.quote_drafts FROM anon;
REVOKE ALL ON public.quote_drafts FROM authenticated;

DROP POLICY IF EXISTS quote_drafts_owner ON public.quote_drafts;
CREATE POLICY quote_drafts_owner ON public.quote_drafts
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
-- (La política es defensa en profundidad: hoy authenticated no tiene privilegios de tabla;
--  si alguien se los concediera por error, RLS seguiría limitando a las filas propias.)

-- -----------------------------------------------------------------------------
-- B.3 Funciones (SECURITY DEFINER, search_path fijo, auth.uid() explícito)
-- -----------------------------------------------------------------------------

-- ---- guardar (crear/actualizar) ----------------------------------------------
CREATE OR REPLACE FUNCTION public.quote_draft_save(
  p_id                    uuid,
  p_expected_version      integer,
  p_request_id            uuid,
  p_payload               jsonb,
  p_quote_type            text DEFAULT NULL,
  p_client_name           text DEFAULT NULL,
  p_source_quote_id       uuid DEFAULT NULL,
  p_base_content_revision uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  r          public.quote_drafts%ROWTYPE;
  v_existing uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'quote_draft: sesión requerida' USING ERRCODE = '28000';
  END IF;
  IF p_id IS NULL OR p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 0 THEN
    RAISE EXCEPTION 'quote_draft: parámetros inválidos' USING ERRCODE = '22023';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'quote_draft: el contenido debe ser un objeto JSON' USING ERRCODE = '22023';
  END IF;
  IF octet_length(p_payload::text) > 262144 THEN
    RAISE EXCEPTION 'quote_draft: el borrador excede el tamaño máximo (256 KiB)' USING ERRCODE = '54000';
  END IF;
  IF p_quote_type IS NOT NULL AND p_quote_type NOT IN ('instalacion','servicio','venta') THEN
    RAISE EXCEPTION 'quote_draft: tipo de cotización inválido' USING ERRCODE = '22023';
  END IF;
  IF p_client_name IS NOT NULL AND char_length(p_client_name) > 200 THEN
    p_client_name := left(p_client_name, 200); -- solo para la lista; el nombre completo vive en payload
  END IF;
  IF p_source_quote_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.quotes WHERE id = p_source_quote_id) THEN
    RAISE EXCEPTION 'quote_draft: la cotización de origen no existe' USING ERRCODE = '22023';
  END IF;

  -- Serialización: por borrador y, si es edición, por (usuario, cotización de origen).
  PERFORM pg_advisory_xact_lock(hashtextextended('quote_draft:' || p_id::text, 0));
  IF p_source_quote_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('quote_draft_src:' || v_uid::text || ':' || p_source_quote_id::text, 0));
  END IF;

  SELECT * INTO r FROM public.quote_drafts WHERE id = p_id FOR UPDATE;

  IF FOUND THEN
    IF r.user_id <> v_uid THEN
      -- El id pertenece a otra persona: no se revela nada; el cliente debe generar otro id.
      RETURN jsonb_build_object('ok', false, 'code', 'id_unavailable');
    END IF;
    IF r.status = 'published' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'already_published', 'published_quote_id', r.published_quote_id);
    END IF;
    IF r.last_request_id = p_request_id THEN
      -- Respuesta perdida: mismo intento reenviado. Ya está aplicado: no se vuelve a aplicar.
      RETURN jsonb_build_object('ok', true, 'replay', true, 'created', false, 'id', r.id, 'version', r.version, 'updated_at', r.updated_at);
    END IF;
    IF p_expected_version <> r.version THEN
      RETURN jsonb_build_object('ok', false, 'code', 'version_conflict', 'current_version', r.version, 'updated_at', r.updated_at);
    END IF;
    IF p_source_quote_id IS DISTINCT FROM r.source_quote_id THEN
      RAISE EXCEPTION 'quote_draft: la cotización de origen no puede cambiar' USING ERRCODE = '22023';
    END IF;
    UPDATE public.quote_drafts
       SET payload = p_payload, quote_type = p_quote_type, client_name = p_client_name,
           version = r.version + 1, last_request_id = p_request_id, updated_at = now()
     WHERE id = p_id
     RETURNING * INTO r;
    RETURN jsonb_build_object('ok', true, 'replay', false, 'created', false, 'id', r.id, 'version', r.version, 'updated_at', r.updated_at);
  END IF;

  -- No existe: solo se crea con versión esperada 0 (nunca se "resucita" un borrador eliminado en silencio).
  IF p_expected_version <> 0 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;
  IF p_source_quote_id IS NOT NULL THEN
    SELECT id INTO v_existing FROM public.quote_drafts
     WHERE user_id = v_uid AND source_quote_id = p_source_quote_id AND status = 'open';
    IF FOUND THEN
      RETURN jsonb_build_object('ok', false, 'code', 'source_draft_exists', 'existing_id', v_existing);
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.quote_drafts
      (id, user_id, quote_type, client_name, source_quote_id, base_content_revision, payload, last_request_id)
    VALUES
      (p_id, v_uid, p_quote_type, p_client_name, p_source_quote_id, p_base_content_revision, p_payload, p_request_id)
    RETURNING * INTO r;
  EXCEPTION WHEN unique_violation THEN
    SELECT id INTO v_existing FROM public.quote_drafts
     WHERE user_id = v_uid AND source_quote_id = p_source_quote_id AND status = 'open';
    IF FOUND THEN
      RETURN jsonb_build_object('ok', false, 'code', 'source_draft_exists', 'existing_id', v_existing);
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'id_unavailable');
  END;
  RETURN jsonb_build_object('ok', true, 'replay', false, 'created', true, 'id', r.id, 'version', r.version, 'updated_at', r.updated_at);
END;
$$;

-- ---- listar (paginado; sin el contenido) -------------------------------------
CREATE OR REPLACE FUNCTION public.quote_draft_list(p_limit integer DEFAULT 10, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 10), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total  integer;
  v_items  jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'quote_draft: sesión requerida' USING ERRCODE = '28000';
  END IF;
  SELECT count(*) INTO v_total FROM public.quote_drafts WHERE user_id = v_uid;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'quote_type', s.quote_type, 'client_name', s.client_name,
           'source_quote_id', s.source_quote_id, 'status', s.status, 'version', s.version,
           'created_at', s.created_at, 'updated_at', s.updated_at) ORDER BY s.updated_at DESC, s.id DESC), '[]'::jsonb)
    INTO v_items
    FROM (SELECT * FROM public.quote_drafts WHERE user_id = v_uid
           ORDER BY updated_at DESC, id DESC LIMIT v_limit OFFSET v_offset) s;
  RETURN jsonb_build_object('ok', true, 'total', v_total, 'limit', v_limit, 'offset', v_offset, 'items', v_items);
END;
$$;

-- ---- leer uno (con contenido) -------------------------------------------------
CREATE OR REPLACE FUNCTION public.quote_draft_get(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  r     public.quote_drafts%ROWTYPE;
  v_src jsonb := NULL;
  v_lnk jsonb := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'quote_draft: sesión requerida' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO r FROM public.quote_drafts WHERE id = p_id AND user_id = v_uid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;
  IF r.source_quote_id IS NOT NULL THEN
    SELECT jsonb_build_object('exists', true, 'content_revision', q.content_revision, 'lifecycle_status', q.lifecycle_status)
      INTO v_src FROM public.quotes q WHERE q.id = r.source_quote_id;
  END IF;
  IF r.linked_quote_id IS NOT NULL THEN
    SELECT jsonb_build_object('exists', true, 'content_revision', q.content_revision, 'lifecycle_status', q.lifecycle_status)
      INTO v_lnk FROM public.quotes q WHERE q.id = r.linked_quote_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'draft', jsonb_build_object(
      'id', r.id, 'quote_type', r.quote_type, 'client_name', r.client_name, 'source_quote_id', r.source_quote_id,
      'base_content_revision', r.base_content_revision, 'payload', r.payload, 'schema_version', r.schema_version,
      'version', r.version, 'status', r.status, 'linked_quote_id', r.linked_quote_id,
      'published_quote_id', r.published_quote_id, 'created_at', r.created_at, 'updated_at', r.updated_at),
    'source', v_src, 'linked', v_lnk);
END;
$$;

-- ---- reservar la identidad de la cotización ANTES de crearla (persistente e idempotente) ----------------------
-- El formulario elige un uuid, lo reserva aquí y SOLO ENTONCES inserta la fila de quotes con ESE id. Si la respuesta se pierde, la pantalla se recarga o el borrador se reanuda desde otro
-- navegador o sesión del mismo usuario, la cotización iniciada se localiza por ese id y se reutiliza: la clave primaria de quotes impide una segunda fila con él.
--  · idempotente: el mismo id repetido = ok (replay=true);
--  · otro id cuando ya hay uno reservado = 'already_linked' con el id vigente: el cliente lo ADOPTA (así dos sesiones convergen en una sola cotización);
--  · una reserva NUEVA solo puede apuntar a un id que NO existe todavía en quotes y que NINGÚN otro borrador tiene reservado; en ambos casos responde el MISMO código genérico 'id_unavailable' (sin datos de
--    ninguna cotización ni borrador ajeno: ni existencia, ni estado, ni dueño). Repetir el id YA reservado por este borrador sigue siendo ok aunque la fila ya exista (recuperación idempotente);
--  · no aplica a borradores de edición (la cotización ya existe: 'not_applicable').
-- No escribe en quotes ni en ninguna otra tabla; solo la columna linked_quote_id del propio borrador (sin cambiar version: no genera conflictos de edición).
-- Un SEGUNDO borrador (del mismo usuario o de otro) NO puede compartir la reserva: el índice único quote_drafts_reserved_quote_uk lo impide (id_unavailable). Compartirla permitiría que dos
-- borradores publiquen la MISMA cotización y que marcar uno como publicado dejara reanudable al otro; cada reserva identifica UNA cotización iniciada por UN borrador.
CREATE OR REPLACE FUNCTION public.quote_draft_reserve_quote(p_id uuid, p_quote_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  r     public.quote_drafts%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'quote_draft: sesión requerida' USING ERRCODE = '28000';
  END IF;
  IF p_id IS NULL OR p_quote_id IS NULL THEN
    RAISE EXCEPTION 'quote_draft: parámetros inválidos' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('quote_draft:' || p_id::text, 0));
  SELECT * INTO r FROM public.quote_drafts WHERE id = p_id AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;
  IF r.status = 'published' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_published', 'published_quote_id', r.published_quote_id);
  END IF;
  IF r.source_quote_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_applicable');
  END IF;
  IF r.linked_quote_id IS NOT NULL THEN
    IF r.linked_quote_id = p_quote_id THEN
      RETURN jsonb_build_object('ok', true, 'id', p_id, 'linked_quote_id', r.linked_quote_id, 'replay', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'already_linked', 'linked_quote_id', r.linked_quote_id);
  END IF;
  -- Reserva NUEVA: el id no puede ser el de una cotización ya existente (publicada o no) ni estar reservado por otro borrador.
  -- ORDEN DE BLOQUEOS (siempre este): 1.º el del borrador ('quote_draft:'), 2.º el del id de cotización ('quote_id:'). El trigger de quotes solo toma el 2.º, así que no hay ciclo posible.
  -- Este bloqueo es el MISMO que toma quote_reserved_id_guard al insertar en quotes: serializa «comprobar que no existe + reservar» frente a «insertar», sin ventana entre ambos.
  PERFORM pg_advisory_xact_lock(hashtextextended('quote_id:' || p_quote_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.quotes WHERE id = p_quote_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'id_unavailable');
  END IF;
  BEGIN
    UPDATE public.quote_drafts SET linked_quote_id = p_quote_id WHERE id = p_id;
  EXCEPTION WHEN unique_violation THEN -- otro borrador (de cualquier usuario) ya reservó este uuid; también si dos transacciones compiten
    RETURN jsonb_build_object('ok', false, 'code', 'id_unavailable');
  END;
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'linked_quote_id', p_quote_id, 'replay', false);
END;
$$;

-- ---- marcar como publicado (lápida) ------------------------------------------
-- SOLO con la cotización RESERVADA por el borrador (cotización nueva) o con su cotización de ORIGEN (edición). Cualquier otro id → 'quote_mismatch', exista o no (mismo código: no revela nada de otras
-- cotizaciones). No modifica linked_quote_id (la reserva ya está fijada y no cambia). Repetir lo ya marcado = replay.
CREATE OR REPLACE FUNCTION public.quote_draft_mark_published(p_id uuid, p_quote_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  r     public.quote_drafts%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'quote_draft: sesión requerida' USING ERRCODE = '28000';
  END IF;
  IF p_id IS NULL OR p_quote_id IS NULL THEN
    RAISE EXCEPTION 'quote_draft: parámetros inválidos' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('quote_draft:' || p_id::text, 0));
  SELECT * INTO r FROM public.quote_drafts WHERE id = p_id AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;
  IF r.status = 'published' THEN
    IF r.published_quote_id = p_quote_id THEN
      RETURN jsonb_build_object('ok', true, 'id', p_id, 'published_quote_id', p_quote_id, 'replay', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'already_published', 'published_quote_id', r.published_quote_id);
  END IF;
  IF p_quote_id IS DISTINCT FROM coalesce(r.linked_quote_id, r.source_quote_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'quote_mismatch');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.quotes WHERE id = p_quote_id) THEN -- ya es la cotización PROPIA del borrador (reservada que aún no se creó, u origen eliminado)
    RAISE EXCEPTION 'quote_draft: la cotización aún no existe' USING ERRCODE = '22023';
  END IF;
  UPDATE public.quote_drafts
     SET status = 'published', published_quote_id = p_quote_id, updated_at = now()
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'published_quote_id', p_quote_id, 'replay', false);
END;
$$;

-- ---- eliminar uno ----------------------------------------------------------------
-- p_expected_version NULL = eliminar sin comprobar versión (p. ej. lápidas); con valor, protege contra
-- eliminar un borrador que otra pestaña acaba de modificar.
CREATE OR REPLACE FUNCTION public.quote_draft_delete(p_id uuid, p_expected_version integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  r     public.quote_drafts%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'quote_draft: sesión requerida' USING ERRCODE = '28000';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('quote_draft:' || coalesce(p_id::text, ''), 0));
  SELECT * INTO r FROM public.quote_drafts WHERE id = p_id AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'deleted', false); -- idempotente: ya no existe (o no es tuyo; no se distingue)
  END IF;
  IF p_expected_version IS NOT NULL AND r.version <> p_expected_version AND r.status = 'open' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'version_conflict', 'current_version', r.version, 'updated_at', r.updated_at);
  END IF;
  DELETE FROM public.quote_drafts WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'deleted', true);
END;
$$;

-- ---- vaciar todo (solo los propios) -------------------------------------------
CREATE OR REPLACE FUNCTION public.quote_draft_delete_all()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_n   integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'quote_draft: sesión requerida' USING ERRCODE = '28000';
  END IF;
  WITH d AS (DELETE FROM public.quote_drafts WHERE user_id = v_uid RETURNING 1)
  SELECT count(*) INTO v_n FROM d;
  RETURN jsonb_build_object('ok', true, 'deleted', v_n);
END;
$$;

-- -----------------------------------------------------------------------------
-- B.4 Permisos de FUNCIONES (separados de los de la tabla)
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.quote_draft_save(uuid, integer, uuid, jsonb, text, text, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quote_draft_list(integer, integer)                                   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quote_draft_get(uuid)                                                FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quote_draft_reserve_quote(uuid, uuid)                                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quote_draft_mark_published(uuid, uuid)                               FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quote_draft_delete(uuid, integer)                                    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.quote_draft_delete_all()                                             FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.quote_draft_save(uuid, integer, uuid, jsonb, text, text, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.quote_draft_list(integer, integer)                                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.quote_draft_get(uuid)                                                TO authenticated;
GRANT EXECUTE ON FUNCTION public.quote_draft_reserve_quote(uuid, uuid)                                 TO authenticated;
GRANT EXECUTE ON FUNCTION public.quote_draft_mark_published(uuid, uuid)                               TO authenticated;
GRANT EXECUTE ON FUNCTION public.quote_draft_delete(uuid, integer)                                    TO authenticated;
GRANT EXECUTE ON FUNCTION public.quote_draft_delete_all()                                             TO authenticated;
-- (service_role conserva lo que Supabase le concede por defecto; ver nota de permisos arriba.)

-- -----------------------------------------------------------------------------
-- B.5 Protección de identidades RESERVADAS en quotes (ÚNICO objeto que toca una tabla existente)
-- -----------------------------------------------------------------------------
-- Alcance acotado: NO introduce propiedad general sobre quotes (las cotizaciones siguen siendo del equipo: la política «authenticated all quotes» y sus candados no cambian). Solo protege el uso
-- de un id que un borrador PRIVADO reservó: mientras esa reserva exista, únicamente el dueño del borrador puede insertar en quotes una fila con ese id. Cualquier otro id (todos los demás
-- INSERT: cotizaciones sin borrador, recibos, contratación manual y pública, que generan ids nuevos) pasa sin cambios.
--  · Orden de bloqueos: el trigger toma SOLO el bloqueo 'quote_id:<id>' (el mismo que quote_draft_reserve_quote toma DESPUÉS del suyo de borrador): sin ciclos.
--  · Error neutro: ERRCODE 42501 'quote: identificador no disponible', sin dueño, borrador ni datos de ninguna cotización; se lanza ANTES de la comprobación de la clave primaria, de modo que un tercero
--    no puede distinguir «reservado» de «existente» ni de «libre».
--  · La reserva se libera sola al eliminar/vaciar el borrador (o el usuario): no deja bloqueos permanentes.
--  · Si la tabla quote_drafts no existiera (p. ej. reversa mal ordenada), la guarda NO bloquea los INSERT de quotes (solo undefined_table); la reversa elimina el trigger ANTES que la tabla.
--  · SECURITY DEFINER (lee quote_drafts aunque authenticated no tenga acceso directo); search_path fijo; EXECUTE revocado a todos (un trigger no necesita EXECUTE de quien inserta).
CREATE OR REPLACE FUNCTION public.quote_reserved_id_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('quote_id:' || NEW.id::text, 0));
  BEGIN
    IF EXISTS (SELECT 1 FROM public.quote_drafts d WHERE d.linked_quote_id = NEW.id AND d.user_id IS DISTINCT FROM auth.uid()) THEN
      RAISE EXCEPTION 'quote: identificador no disponible' USING ERRCODE = '42501';
    END IF;
  EXCEPTION WHEN undefined_table THEN
    RETURN NEW; -- sin tabla de borradores no hay reservas que proteger
  END;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.quote_reserved_id_guard() FROM PUBLIC, anon, authenticated, service_role; -- los privilegios por defecto de Supabase la habrían abierto a esos roles

DROP TRIGGER IF EXISTS trg_quote_reserved_id_guard ON public.quotes;
CREATE TRIGGER trg_quote_reserved_id_guard
  BEFORE INSERT ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.quote_reserved_id_guard();
-- (service_role y los procesos del servidor tienen auth.uid() nulo: solo quedarían bloqueados si insertaran un id reservado, que ninguno hace.)
