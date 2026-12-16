-- fase-n3g-eliminacion-reversa.sql — revierte los dos pasos.
-- LÍMITE REAL: en cuanto existe UNA eliminación, revertir haría reaparecer cotizaciones con enlaces revocados, sin sus archivos o sin sus eventos,
-- y perdería las referencias pendientes de limpieza. En ese caso ABORTA sin cambiar nada: solo cabe corregir hacia adelante.
-- Orden: primero volver a publicar la app anterior (o aceptar que la nueva falle al listar/eliminar) y después ejecutar esto.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE public.quotes IN SHARE ROW EXCLUSIVE MODE;   -- nadie elimina mientras se comprueba

DO $$
DECLARE v_q bigint; v_t bigint;
BEGIN
  SELECT count(*) INTO v_q FROM public.quotes WHERE deleted_at IS NOT NULL;
  SELECT count(*) INTO v_t FROM public.quote_cleanup_tasks;
  IF v_q > 0 OR v_t > 0 THEN
    RAISE EXCEPTION 'REVERSA BLOQUEADA: hay % registros eliminados y % tareas de limpieza. No se cambió nada; corrija hacia adelante.', v_q, v_t USING ERRCODE = 'QD900';
  END IF;
END
$$;

DROP POLICY IF EXISTS quotes_no_direct_delete ON public.quotes;
DROP POLICY quotes_hide_deleted ON public.quotes;
DROP POLICY services_hide_deleted ON public.services;
DROP POLICY quote_documents_deleted_insert ON storage.objects;
DROP POLICY quote_documents_deleted_update ON storage.objects;

DROP TRIGGER trg_quote_deleted_guard ON public.quotes;
DROP TRIGGER trg_zz_quote_deleted_preserve ON public.quotes;
DROP TRIGGER trg_services_quote_deleted ON public.services;
DROP TRIGGER trg_tokens_quote_deleted ON public.quote_acceptance_tokens;
DROP TRIGGER trg_revision_links_quote_deleted ON public.quote_revision_links;
DROP TRIGGER trg_link_requests_quote_deleted ON public.quote_link_requests;

DROP FUNCTION public.quote_delete(uuid, uuid, uuid, text);
DROP FUNCTION public.client_quote_history(uuid);
DROP FUNCTION public.client_has_quotes(uuid);
DROP FUNCTION public.quote_deleted_info(uuid[]);
DROP FUNCTION public.quote_draft_blocked(uuid[]);
DROP FUNCTION public.quote_cleanup_status();
DROP FUNCTION public.quote_cleanup_claim(uuid, uuid[]);
DROP FUNCTION public.quote_cleanup_finish(uuid, uuid, boolean, text);
DROP FUNCTION public.quote_cleanup_sweep(uuid);
DROP FUNCTION public.quote_cleanup_add_event(uuid, text, uuid);
DROP FUNCTION public.next_quote_folio(text);
DROP FUNCTION public.quote_storage_folder_open(text, text);
DROP FUNCTION public.quote_deleted_guard();
DROP FUNCTION public.quote_deleted_preserve();
DROP FUNCTION public.quote_deleted_services_guard();
DROP FUNCTION public.quote_deleted_child_guard();
DROP FUNCTION public.quote_is_deleted(uuid);

DROP TABLE public.quote_cleanup_tasks;
DROP INDEX public.quotes_deleted_client_idx;
ALTER TABLE public.quotes DROP CONSTRAINT quotes_deleted_ck,
  DROP COLUMN deleted_at, DROP COLUMN deleted_by, DROP COLUMN deleted_reason, DROP COLUMN delete_request_id;

COMMIT;
