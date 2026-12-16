-- fase-n3g-eliminacion-migracion.sql — Eliminación integral de cotizaciones (eliminación LÓGICA + cola de limpieza).
--
-- PASO 1 de 2 (aditivo). Aplicar ANTES de publicar la app que lo usa. La app anterior sigue funcionando: todavía puede borrar físicamente.
-- El PASO 2 (fase-n3g-eliminacion-cierre.sql) prohíbe el borrado físico y se aplica DESPUÉS de publicar la app nueva.
--
-- Qué hace:
--   * Marca de eliminación en quotes, separada del estado comercial (status / lifecycle_status) y del operativo (services.status).
--   * quote_delete(): elegibilidad, autor, motivo, revocación de enlaces, encolado de limpieza y auditoría en UNA transacción.
--   * Las eliminadas dejan de ser visibles en las lecturas normales (políticas RESTRICTIVE); el histórico se lee con client_quote_history().
--   * Congelación: una eliminada no se edita, publica, renueva, contrata, ni recibe enlaces, servicios o archivos nuevos.
--   * Cola quote_cleanup_tasks (Calendar y archivos) con estados, intentos, error y arrendamiento; solo la procesa el servidor.
-- No borra ni modifica ningún dato existente. Reversa: fase-n3g-eliminacion-reversa.sql (aborta si ya hubo eliminaciones).

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- 1. Marca de eliminación
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid,
  ADD COLUMN IF NOT EXISTS deleted_reason text,
  ADD COLUMN IF NOT EXISTS delete_request_id uuid;

ALTER TABLE public.quotes
  ADD CONSTRAINT quotes_deleted_ck CHECK (
    (deleted_at IS NULL AND deleted_by IS NULL AND deleted_reason IS NULL AND delete_request_id IS NULL)
    OR (deleted_at IS NOT NULL AND deleted_by IS NOT NULL AND delete_request_id IS NOT NULL AND (deleted_reason IS NULL OR char_length(deleted_reason) <= 300))
  );

CREATE INDEX IF NOT EXISTS quotes_deleted_client_idx ON public.quotes (client_id, deleted_at DESC) WHERE deleted_at IS NOT NULL;

-- ---------------------------------------------------------------- 2. Cola de limpieza
CREATE TABLE public.quote_cleanup_tasks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id    uuid NOT NULL REFERENCES public.quotes (id),
  kind        text NOT NULL CHECK (kind IN ('archivo', 'calendar')),
  target      text NOT NULL,                       -- archivo: ruta dentro de quote_documents · calendar: id del servicio
  event_id    text,                                -- calendar: referencia al evento, copiada ANTES de cualquier limpieza
  owner_id    uuid,                                -- calendar: en qué calendario está
  status      text NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'en_proceso', 'hecha', 'fallida', 'retenida')),
  attempts    integer NOT NULL DEFAULT 0,
  error_code  text CHECK (error_code IS NULL OR error_code ~ '^[a-z_]{1,40}$'),   -- vocabulario fijo: nunca mensajes crudos
  lease_token uuid,
  lease_until timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  done_at     timestamptz,
  CHECK (kind <> 'calendar' OR event_id IS NOT NULL)
);
-- Una tarea por operación: el mismo archivo, o el mismo evento de un servicio, no se encola dos veces.
CREATE UNIQUE INDEX quote_cleanup_tasks_op_key ON public.quote_cleanup_tasks (quote_id, kind, target, (coalesce(event_id, '')));
ALTER TABLE public.quote_cleanup_tasks ENABLE ROW LEVEL SECURITY;   -- sin políticas: solo las funciones de abajo y service_role
REVOKE ALL ON public.quote_cleanup_tasks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.quote_cleanup_tasks TO service_role;

-- ---------------------------------------------------------------- 3. Utilidad
CREATE FUNCTION public.quote_is_deleted(p_quote_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$ SELECT EXISTS (SELECT 1 FROM public.quotes WHERE id = p_quote_id AND deleted_at IS NOT NULL) $$;
REVOKE ALL ON FUNCTION public.quote_is_deleted(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.quote_is_deleted(uuid) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------- 4. Congelación
-- SECURITY INVOKER a propósito (como quote_receipt_guard): current_user distingue una escritura de la app de una de quote_delete().
CREATE FUNCTION public.quote_deleted_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS
$$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.deleted_at IS NOT NULL OR NEW.deleted_by IS NOT NULL OR NEW.deleted_reason IS NOT NULL OR NEW.delete_request_id IS NOT NULL THEN
      RAISE EXCEPTION 'La eliminación solo se registra con quote_delete()' USING ERRCODE = 'QD001';
    END IF;
    IF NEW.related_folio IS NOT NULL AND EXISTS (SELECT 1 FROM public.quotes p WHERE p.folio = NEW.related_folio AND p.deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'La cotización fue eliminada: no admite recibos' USING ERRCODE = 'QD001';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'La cotización % fue eliminada: es solo de consulta', OLD.folio USING ERRCODE = 'QD001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF (NEW.deleted_at, NEW.deleted_by, NEW.deleted_reason, NEW.delete_request_id)
       IS DISTINCT FROM (OLD.deleted_at, OLD.deleted_by, OLD.deleted_reason, OLD.delete_request_id)
     AND current_user IN ('anon', 'authenticated', 'service_role') THEN
    RAISE EXCEPTION 'La eliminación solo se registra con quote_delete()' USING ERRCODE = 'QD001';
  END IF;
  RETURN NEW;
END
$$;
-- El nombre ordena este disparador ANTES que los demás de quotes: la congelación se evalúa primero.
CREATE TRIGGER trg_quote_deleted_guard BEFORE INSERT OR UPDATE OR DELETE ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.quote_deleted_guard();

-- Marcar como eliminada no cambia NINGÚN otro dato. set_quote_valid_until rellenaría valid_until en filas antiguas que no lo tienen (también recibos):
-- este disparador corre el ÚLTIMO (nombre «zz») y devuelve el valor anterior.
CREATE FUNCTION public.quote_deleted_preserve() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS
$$
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN NEW.valid_until := OLD.valid_until; END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_zz_quote_deleted_preserve BEFORE UPDATE ON public.quotes FOR EACH ROW EXECUTE FUNCTION public.quote_deleted_preserve();

-- Servicios de una eliminada: no se crean ni se borran; solo se puede RETIRAR la referencia a un evento de Calendar.
CREATE FUNCTION public.quote_deleted_services_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE
  v_deleted boolean;
  v_changed text[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT q.deleted_at IS NOT NULL INTO v_deleted FROM public.quotes q WHERE q.id = NEW.quote_id FOR KEY SHARE;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT q.deleted_at IS NOT NULL INTO v_deleted FROM public.quotes q WHERE q.id = OLD.quote_id;
  ELSE
    SELECT bool_or(s.deleted_at IS NOT NULL) INTO v_deleted
      FROM (SELECT deleted_at FROM public.quotes WHERE id IN (OLD.quote_id, NEW.quote_id) FOR KEY SHARE NOWAIT) s;
  END IF;
  IF v_deleted IS NOT TRUE THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    SELECT coalesce(array_agg(k), '{}') INTO v_changed FROM jsonb_object_keys(to_jsonb(NEW)) k WHERE to_jsonb(NEW) -> k IS DISTINCT FROM to_jsonb(OLD) -> k;
    IF v_changed <@ ARRAY['updated_at', 'google_event_id', 'google_event_link', 'sync_status', 'sync_error']::text[]
       AND (NOT 'google_event_id' = ANY (v_changed) OR NEW.google_event_id IS NULL)
       AND (NOT 'google_event_link' = ANY (v_changed) OR NEW.google_event_link IS NULL)
       AND (NOT 'sync_error' = ANY (v_changed) OR NEW.sync_error IS NULL)
       AND (NOT 'sync_status' = ANY (v_changed) OR NEW.sync_status = 'no_agendado') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'La cotización fue eliminada: su servicio es solo de consulta' USING ERRCODE = 'QD001';
END
$$;
REVOKE ALL ON FUNCTION public.quote_deleted_services_guard() FROM PUBLIC;
CREATE TRIGGER trg_services_quote_deleted BEFORE INSERT OR UPDATE OR DELETE ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.quote_deleted_services_guard();

-- Enlaces: una eliminada no recibe tokens, vínculos de revisión ni solicitudes de regeneración nuevos.
CREATE FUNCTION public.quote_deleted_child_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE v_deleted boolean;
BEGIN
  SELECT q.deleted_at IS NOT NULL INTO v_deleted FROM public.quotes q WHERE q.id = NEW.quote_id FOR KEY SHARE;
  IF v_deleted IS TRUE THEN
    RAISE EXCEPTION 'La cotización fue eliminada: no admite enlaces nuevos' USING ERRCODE = 'QD001';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.quote_deleted_child_guard() FROM PUBLIC;
CREATE TRIGGER trg_tokens_quote_deleted BEFORE INSERT ON public.quote_acceptance_tokens FOR EACH ROW EXECUTE FUNCTION public.quote_deleted_child_guard();
CREATE TRIGGER trg_revision_links_quote_deleted BEFORE INSERT ON public.quote_revision_links FOR EACH ROW EXECUTE FUNCTION public.quote_deleted_child_guard();
CREATE TRIGGER trg_link_requests_quote_deleted BEFORE INSERT ON public.quote_link_requests FOR EACH ROW EXECUTE FUNCTION public.quote_deleted_child_guard();

-- ---------------------------------------------------------------- 5. Visibilidad
CREATE POLICY quotes_hide_deleted ON public.quotes AS RESTRICTIVE FOR SELECT TO public USING (deleted_at IS NULL);
CREATE POLICY services_hide_deleted ON public.services AS RESTRICTIVE FOR SELECT TO public USING (NOT public.quote_is_deleted(quote_id));

-- Storage: no se suben ni reescriben archivos en la carpeta de una eliminada (evita huérfanos de una pestaña que quedó abierta).
CREATE FUNCTION public.quote_storage_folder_open(p_bucket text, p_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$
  SELECT p_bucket <> 'quote_documents'
      OR NOT EXISTS (SELECT 1 FROM public.quotes q WHERE q.deleted_at IS NOT NULL AND starts_with(p_name, 'quotes/' || q.id::text || '/'))
$$;
REVOKE ALL ON FUNCTION public.quote_storage_folder_open(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.quote_storage_folder_open(text, text) TO anon, authenticated, service_role;
CREATE POLICY quote_documents_deleted_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.quote_storage_folder_open(bucket_id, name));
CREATE POLICY quote_documents_deleted_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.quote_storage_folder_open(bucket_id, name)) WITH CHECK (public.quote_storage_folder_open(bucket_id, name));

-- ---------------------------------------------------------------- 6. Folio: también cuenta las eliminadas
CREATE FUNCTION public.next_quote_folio(p_status text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE
  v_prefix text;
  v_n      integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'next_quote_folio requiere un usuario autenticado' USING ERRCODE = '28000'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('cotizacion', 'recibo') THEN RAISE EXCEPTION 'Tipo de folio inválido' USING ERRCODE = '22023'; END IF;
  v_prefix := CASE p_status WHEN 'recibo' THEN 'REC' ELSE 'COT' END || '-' || to_char(now() AT TIME ZONE 'America/Mexico_City', 'YYYY') || '-';
  SELECT coalesce(max((substring(folio FROM '-([0-9]+)$'))::integer), 0) INTO v_n
    FROM public.quotes WHERE status = p_status AND starts_with(folio, v_prefix) AND folio ~ '-[0-9]{1,9}$';
  RETURN v_prefix || lpad((v_n + 1)::text, greatest(4, length((v_n + 1)::text)), '0');
END
$$;
REVOKE ALL ON FUNCTION public.next_quote_folio(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_quote_folio(text) TO authenticated, service_role;

-- ---------------------------------------------------------------- 7. Eliminar
CREATE FUNCTION public.quote_delete(p_quote_id uuid, p_request_id uuid, p_expected_revision uuid DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS
$$
DECLARE
  v_uid      uuid := auth.uid();
  q          public.quotes%ROWTYPE;
  v_reason   text;
  v_accepted boolean;
  v_folder   text;
  v_now      timestamptz;
  v_files    integer := 0;
  v_kept     integer := 0;
  v_events   integer := 0;
  v_receipts integer := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'quote_delete requiere un usuario autenticado' USING ERRCODE = '28000'; END IF;
  IF p_quote_id IS NULL OR p_request_id IS NULL THEN RAISE EXCEPTION 'quote_delete: parámetros inválidos' USING ERRCODE = '22023'; END IF;
  v_reason := nullif(btrim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g')), '');
  IF char_length(v_reason) > 300 THEN RETURN jsonb_build_object('ok', false, 'code', 'reason_too_long'); END IF;

  -- Mismo orden de bloqueo que aceptar, contratar, cancelar y revocar: primero la cotización.
  SELECT * INTO q FROM public.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'not_found'); END IF;
  IF q.status <> 'cotizacion' THEN RETURN jsonb_build_object('ok', false, 'code', 'is_receipt'); END IF;
  IF q.deleted_at IS NOT NULL THEN
    -- Doble clic, respuesta perdida o segunda sesión: no se repite nada.
    RETURN jsonb_build_object('ok', true, 'already', true, 'replay', q.delete_request_id = p_request_id, 'folio', q.folio,
      'pending', (SELECT count(*) FROM public.quote_cleanup_tasks t WHERE t.quote_id = q.id AND t.status IN ('pendiente', 'en_proceso', 'fallida')));
  END IF;
  IF q.lifecycle_status = 'contratado' OR (q.lifecycle_status = 'cotizacion' AND q.contracted IS TRUE) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'accepted', 'folio', q.folio);
  END IF;
  IF q.lifecycle_status IS DISTINCT FROM 'cotizacion' AND q.lifecycle_status IS DISTINCT FROM 'cancelado' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unknown_state', 'folio', q.folio);
  END IF;
  IF p_expected_revision IS DISTINCT FROM q.content_revision THEN
    RETURN jsonb_build_object('ok', false, 'code', 'changed', 'folio', q.folio);
  END IF;
  IF q.lifecycle_status = 'cancelado' AND v_reason IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'reason_required', 'folio', q.folio);
  END IF;

  PERFORM 1 FROM public.services WHERE quote_id = q.id ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.services WHERE quote_id = q.id AND status = 'realizado') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'service_done', 'folio', q.folio);
  END IF;

  v_accepted := q.lifecycle_status = 'cancelado'
             OR EXISTS (SELECT 1 FROM public.quote_acceptance_events e WHERE e.quote_id = q.id)
             OR EXISTS (SELECT 1 FROM public.quotes r WHERE r.status = 'recibo' AND r.related_folio = q.folio);
  v_now := clock_timestamp();
  v_folder := 'quotes/' || q.id::text || '/';

  -- Calendar: la referencia queda registrada en la cola ANTES de que nada la retire.
  INSERT INTO public.quote_cleanup_tasks (quote_id, kind, target, event_id, owner_id)
  SELECT q.id, 'calendar', s.id::text, s.google_event_id, s.calendar_owner
    FROM public.services s WHERE s.quote_id = q.id AND s.google_event_id IS NOT NULL;
  GET DIAGNOSTICS v_events = ROW_COUNT;

  -- Archivos: solo de cotizaciones que NUNCA fueron aceptadas. Los protegidos por un recibo se anotan como retenidos.
  IF NOT v_accepted THEN
    INSERT INTO public.quote_cleanup_tasks (quote_id, kind, target, status)
    SELECT q.id, 'archivo', o.name, CASE WHEN public.receipt_asset_protected(o.bucket_id, o.name) THEN 'retenida' ELSE 'pendiente' END
      FROM storage.objects o WHERE o.bucket_id = 'quote_documents' AND starts_with(o.name, v_folder);
    SELECT count(*) FILTER (WHERE status = 'pendiente'), count(*) FILTER (WHERE status = 'retenida') INTO v_files, v_kept
      FROM public.quote_cleanup_tasks WHERE quote_id = q.id AND kind = 'archivo';
  END IF;

  UPDATE public.quote_acceptance_tokens
     SET status = 'revoked', revoked_at = v_now, revoked_by = v_uid, revoke_reason = 'other', revoke_note = 'Cotización eliminada'
   WHERE quote_id = q.id AND status = 'active';

  -- Recibos primero (se marcan y salen de la operación; no se borran ni cambian sus datos congelados).
  UPDATE public.quotes SET deleted_at = v_now, deleted_by = v_uid, delete_request_id = p_request_id
   WHERE status = 'recibo' AND related_folio = q.folio AND deleted_at IS NULL;
  GET DIAGNOSTICS v_receipts = ROW_COUNT;

  UPDATE public.quotes SET deleted_at = v_now, deleted_by = v_uid, deleted_reason = v_reason, delete_request_id = p_request_id
   WHERE id = q.id;

  INSERT INTO public.audit_log (entity_type, entity_id, event_type, actor_user_id, detail)
  VALUES ('quote', q.id, 'quote_deleted', v_uid, jsonb_build_object(
    'folio', q.folio, 'lifecycle_status', q.lifecycle_status, 'reason', v_reason, 'ever_accepted', v_accepted,
    'receipts', v_receipts, 'files_queued', v_files, 'files_protected', v_kept, 'calendar_queued', v_events));

  RETURN jsonb_build_object('ok', true, 'already', false, 'replay', false, 'folio', q.folio, 'ever_accepted', v_accepted,
    'receipts', v_receipts, 'files', v_files, 'events', v_events, 'pending', v_files + v_events);
END
$$;
REVOKE ALL ON FUNCTION public.quote_delete(uuid, uuid, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.quote_delete(uuid, uuid, uuid, text) TO authenticated;

-- ---------------------------------------------------------------- 8. Lecturas
-- Histórico informativo de un cliente (NULL = eliminadas sin cliente vinculado): sin rutas de archivos, sin enlaces y sin nada accionable.
CREATE FUNCTION public.client_quote_history(p_client_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'client_quote_history requiere un usuario autenticado' USING ERRCODE = '28000'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'id', q.id, 'folio', q.folio, 'client_name', q.client_name, 'quote_type', q.quote_type, 'currency', q.currency,
             'subtotal', q.subtotal, 'discount', q.discount, 'iva', q.iva, 'total', q.total,
             'created_at', q.created_at, 'valid_until', q.valid_until, 'previous_state', q.lifecycle_status,
             'deleted_at', q.deleted_at, 'deleted_reason', q.deleted_reason, 'deleted_by', u.email,
             'accepted_at', (SELECT max(e.accepted_at) FROM public.quote_acceptance_events e WHERE e.quote_id = q.id),
             'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('folio', r.folio, 'total', r.total, 'currency', r.currency,
                                     'status', r.receipt_status, 'created_at', r.created_at) ORDER BY r.folio)
                                     FROM public.quotes r WHERE r.status = 'recibo' AND r.related_folio = q.folio), '[]'::jsonb))
           ORDER BY q.deleted_at DESC, q.folio DESC)
      FROM public.quotes q LEFT JOIN auth.users u ON u.id = q.deleted_by
     WHERE q.client_id IS NOT DISTINCT FROM p_client_id AND q.status = 'cotizacion' AND q.deleted_at IS NOT NULL), '[]'::jsonb);
END
$$;
REVOKE ALL ON FUNCTION public.client_quote_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_quote_history(uuid) TO authenticated, service_role;

-- ¿El cliente tiene cualquier registro, visible o eliminado? (para no ofrecer borrarlo físicamente)
CREATE FUNCTION public.client_has_quotes(p_client_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'client_has_quotes requiere un usuario autenticado' USING ERRCODE = '28000'; END IF;
  RETURN EXISTS (SELECT 1 FROM public.quotes WHERE client_id = p_client_id);
END
$$;
REVOKE ALL ON FUNCTION public.client_has_quotes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_has_quotes(uuid) TO authenticated, service_role;

-- Folio de una cotización eliminada (para explicar por qué no se abre). Solo id, folio y fecha.
CREATE FUNCTION public.quote_deleted_info(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'quote_deleted_info requiere un usuario autenticado' USING ERRCODE = '28000'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'folio', folio, 'deleted_at', deleted_at))
                     FROM public.quotes WHERE id = ANY ((coalesce(p_ids, '{}'::uuid[]))[1:100]) AND deleted_at IS NOT NULL), '[]'::jsonb);
END
$$;
REVOKE ALL ON FUNCTION public.quote_deleted_info(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quote_deleted_info(uuid[]) TO authenticated, service_role;

-- Borradores PROPIOS cuya cotización (origen o reservada) fue eliminada. No se borran ni se modifican.
CREATE FUNCTION public.quote_draft_blocked(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'quote_draft_blocked requiere un usuario autenticado' USING ERRCODE = '28000'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('draft_id', d.id, 'folio', q.folio, 'deleted_at', q.deleted_at))
                     FROM public.quote_drafts d
                     JOIN public.quotes q ON q.id = coalesce(d.source_quote_id, d.linked_quote_id, d.published_quote_id)
                    WHERE d.user_id = v_uid AND d.id = ANY ((coalesce(p_ids, '{}'::uuid[]))[1:100]) AND q.deleted_at IS NOT NULL), '[]'::jsonb);
END
$$;
REVOKE ALL ON FUNCTION public.quote_draft_blocked(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quote_draft_blocked(uuid[]) TO authenticated;

-- Gestión de limpieza (separada del histórico): solo lo que sigue pendiente, sin rutas ni identificadores de eventos.
CREATE FUNCTION public.quote_cleanup_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'quote_cleanup_status requiere un usuario autenticado' USING ERRCODE = '28000'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(x ORDER BY x ->> 'deleted_at' DESC)
      FROM (SELECT jsonb_build_object(
                     'quote_id', q.id, 'folio', q.folio, 'client_name', q.client_name, 'deleted_at', q.deleted_at,
                     'files', count(*) FILTER (WHERE t.kind = 'archivo'), 'events', count(*) FILTER (WHERE t.kind = 'calendar'),
                     'failed', count(*) FILTER (WHERE t.status = 'fallida'), 'attempts', max(t.attempts),
                     'errors', coalesce(jsonb_agg(DISTINCT t.error_code) FILTER (WHERE t.error_code IS NOT NULL), '[]'::jsonb)) AS x
              FROM public.quote_cleanup_tasks t JOIN public.quotes q ON q.id = t.quote_id
             WHERE t.status IN ('pendiente', 'en_proceso', 'fallida')
             GROUP BY q.id, q.folio, q.client_name, q.deleted_at) s), '[]'::jsonb);
END
$$;
REVOKE ALL ON FUNCTION public.quote_cleanup_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quote_cleanup_status() TO authenticated, service_role;

-- ---------------------------------------------------------------- 9. Procesamiento (solo servidor)
-- Entrega UNA tarea con arrendamiento. p_skip: las ya intentadas en esta pasada (una que acaba de fallar no se repite de inmediato).
CREATE FUNCTION public.quote_cleanup_claim(p_quote_id uuid, p_skip uuid[] DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE
  t       public.quote_cleanup_tasks%ROWTYPE;
  q       public.quotes%ROWTYPE;
  v_token uuid;
BEGIN
  SELECT * INTO q FROM public.quotes WHERE id = p_quote_id;
  IF NOT FOUND OR q.deleted_at IS NULL THEN RETURN jsonb_build_object('task', NULL, 'code', 'not_deleted'); END IF;
  LOOP
    SELECT * INTO t FROM public.quote_cleanup_tasks
     WHERE quote_id = p_quote_id
       AND NOT (id = ANY (coalesce(p_skip, '{}'::uuid[])))
       AND (status IN ('pendiente', 'fallida') OR (status = 'en_proceso' AND lease_until < clock_timestamp()))
     ORDER BY kind DESC, created_at, id            -- primero Calendar, después archivos
     FOR UPDATE SKIP LOCKED LIMIT 1;
    IF NOT FOUND THEN RETURN jsonb_build_object('task', NULL); END IF;
    IF t.kind = 'archivo' AND (public.receipt_asset_protected('quote_documents', t.target)
          OR EXISTS (SELECT 1 FROM public.quotes r WHERE r.status = 'recibo' AND r.related_folio = q.folio)
          OR EXISTS (SELECT 1 FROM public.quote_acceptance_events e WHERE e.quote_id = q.id)
          OR NOT starts_with(t.target, 'quotes/' || q.id::text || '/')) THEN
      UPDATE public.quote_cleanup_tasks SET status = 'retenida', error_code = NULL, lease_token = NULL, lease_until = NULL, updated_at = clock_timestamp() WHERE id = t.id;
      CONTINUE;
    END IF;
    v_token := gen_random_uuid();
    UPDATE public.quote_cleanup_tasks SET status = 'en_proceso', attempts = attempts + 1, lease_token = v_token,
           lease_until = clock_timestamp() + interval '2 minutes', updated_at = clock_timestamp() WHERE id = t.id;
    RETURN jsonb_build_object('task', jsonb_build_object('id', t.id, 'kind', t.kind, 'target', t.target, 'event_id', t.event_id, 'owner_id', t.owner_id, 'lease', v_token));
  END LOOP;
END
$$;

CREATE FUNCTION public.quote_cleanup_finish(p_task_id uuid, p_lease uuid, p_ok boolean, p_error_code text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE t public.quote_cleanup_tasks%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.quote_cleanup_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR t.status <> 'en_proceso' OR t.lease_token IS DISTINCT FROM p_lease THEN RETURN false; END IF;
  IF p_ok THEN
    IF t.kind = 'calendar' THEN
      -- Se retira la referencia solo si sigue siendo el mismo evento que se borró.
      UPDATE public.services SET google_event_id = NULL, google_event_link = NULL, sync_status = 'no_agendado', sync_error = NULL, updated_at = now()
       WHERE id = t.target::uuid AND google_event_id = t.event_id;
    END IF;
    UPDATE public.quote_cleanup_tasks SET status = 'hecha', error_code = NULL, lease_token = NULL, lease_until = NULL, done_at = now(), updated_at = clock_timestamp() WHERE id = t.id;
  ELSE
    UPDATE public.quote_cleanup_tasks SET status = 'fallida', error_code = coalesce(p_error_code, 'error'), lease_token = NULL, lease_until = NULL, updated_at = clock_timestamp() WHERE id = t.id;
  END IF;
  RETURN true;
END
$$;

-- Antes de dar por terminada la limpieza de archivos: vuelve a mirar la carpeta (una subida en vuelo pudo llegar después de eliminar).
CREATE FUNCTION public.quote_cleanup_sweep(p_quote_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE
  q   public.quotes%ROWTYPE;
  v_n integer := 0;
BEGIN
  SELECT * INTO q FROM public.quotes WHERE id = p_quote_id;
  IF NOT FOUND OR q.deleted_at IS NULL THEN RETURN 0; END IF;
  IF q.lifecycle_status = 'cancelado'
     OR EXISTS (SELECT 1 FROM public.quote_acceptance_events e WHERE e.quote_id = q.id)
     OR EXISTS (SELECT 1 FROM public.quotes r WHERE r.status = 'recibo' AND r.related_folio = q.folio) THEN RETURN 0; END IF;
  INSERT INTO public.quote_cleanup_tasks AS t (quote_id, kind, target)
  SELECT q.id, 'archivo', o.name FROM storage.objects o
   WHERE o.bucket_id = 'quote_documents' AND starts_with(o.name, 'quotes/' || q.id::text || '/')
     AND NOT public.receipt_asset_protected(o.bucket_id, o.name)
  ON CONFLICT (quote_id, kind, target, (coalesce(event_id, ''))) DO UPDATE SET status = 'pendiente', done_at = NULL, updated_at = clock_timestamp() WHERE t.status = 'hecha';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;

-- Un evento creado MIENTRAS se eliminaba y que no se pudo retirar en el momento: queda en la cola.
CREATE FUNCTION public.quote_cleanup_add_event(p_service_id uuid, p_event_id text, p_owner uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE v_quote uuid;
BEGIN
  SELECT s.quote_id INTO v_quote FROM public.services s JOIN public.quotes q ON q.id = s.quote_id
   WHERE s.id = p_service_id AND q.deleted_at IS NOT NULL;
  IF v_quote IS NULL OR p_event_id IS NULL THEN RETURN false; END IF;
  INSERT INTO public.quote_cleanup_tasks (quote_id, kind, target, event_id, owner_id)
  VALUES (v_quote, 'calendar', p_service_id::text, p_event_id, p_owner)
  ON CONFLICT (quote_id, kind, target, (coalesce(event_id, ''))) DO NOTHING;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.quote_cleanup_add_event(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_cleanup_add_event(uuid, text, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.quote_cleanup_claim(uuid, uuid[]), public.quote_cleanup_finish(uuid, uuid, boolean, text), public.quote_cleanup_sweep(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_cleanup_claim(uuid, uuid[]), public.quote_cleanup_finish(uuid, uuid, boolean, text), public.quote_cleanup_sweep(uuid)
  TO service_role;

COMMIT;
