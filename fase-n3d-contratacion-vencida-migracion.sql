-- =============================================================================
-- CONTRATACIÓN MANUAL: NO SE REGISTRA LA ACEPTACIÓN DE UNA COTIZACIÓN VENCIDA — MIGRACIÓN
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-recibo-migracion.sql (contract_quote delega en _contract_quote_core). Independiente de fase-n3d-vigencia-*.sql.
-- Qué hace (una sola transacción): contract_quote (vía manual del personal) rechaza con ERRCODE PB041 una cotización PENDIENTE cuya vigencia ya venció
--   (misma regla que la aceptación del cliente: quote_acceptance_is_open, 00:00 America/Mexico_City del día siguiente a valid_until). El personal debe
--   renovar la vigencia o editar y publicar antes de registrar la aceptación.
--   * Idempotencia intacta: una cotización YA contratada devuelve {already_contracted:true} aunque su fecha ya haya pasado (no se evalúa la vigencia).
--   * La cancelada, la que no es cotización y la inexistente siguen siendo rechazadas por el núcleo con sus mensajes de siempre.
--   * No se toca _contract_quote_core (la ruta pública ya revisa el vencimiento en accept_quote_by_token), ni privilegios, ni datos.
-- Orden: aplicar y verificar ANTES de desplegar el código (el botón también se bloquea en pantalla, pero la autoridad es esta función).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
DECLARE
  v_oid oid;
  v_md5 text;
BEGIN
  v_oid := to_regprocedure('public.contract_quote(uuid,text)');
  IF v_oid IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta contract_quote(uuid,text)'; END IF;
  IF to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)') IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta _contract_quote_core (aplica antes fase-n3c3-recibo-migracion.sql)'; END IF;
  IF to_regprocedure('public.quote_acceptance_is_open(date,timestamptz)') IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta quote_acceptance_is_open'; END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 NOT IN ('490489f4465b5287ca8ab573433bbefc', '5c7f4c28247517f8bd3f83a603a97af6') THEN
    RAISE EXCEPTION 'PRECONDICION: contract_quote no es la versión esperada (md5 %). Revisar antes de continuar', v_md5;
  END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = v_oid) !~ '_contract_quote_core' THEN RAISE EXCEPTION 'PRECONDICION: contract_quote no delega en el núcleo'; END IF;
END
$pre$;

-- Foto de privilegios y del núcleo (deben quedar idénticos).
CREATE TEMP TABLE n3d_cq_antes ON COMMIT DROP AS
  SELECT has_function_privilege('anon', 'public.contract_quote(uuid,text)', 'EXECUTE') AS anon_x,
         has_function_privilege('authenticated', 'public.contract_quote(uuid,text)', 'EXECUTE') AS auth_x,
         has_function_privilege('service_role', 'public.contract_quote(uuid,text)', 'EXECUTE') AS svc_x,
         (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)')) AS core_md5,
         (SELECT proowner FROM pg_proc WHERE oid = to_regprocedure('public.contract_quote(uuid,text)')) AS owner_oid;

CREATE OR REPLACE FUNCTION public.contract_quote(
  p_quote_id uuid,
  p_pdf_storage_path text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_actor uuid;
  v_q record;
BEGIN
  v_actor := auth.uid();

  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'contract_quote requiere un usuario autenticado';
  END IF;

  -- [VENCIDA] Se bloquea la fila (el núcleo la vuelve a bloquear en la misma transacción) para decidir con el estado real.
  -- Solo una cotización PENDIENTE y vencida se rechaza: la ya contratada sigue siendo idempotente y el resto lo resuelve el núcleo igual que siempre.
  SELECT status, lifecycle_status, valid_until, folio INTO v_q FROM quotes WHERE id = p_quote_id FOR UPDATE;
  IF FOUND AND v_q.status = 'cotizacion' AND v_q.lifecycle_status = 'cotizacion'
     AND v_q.valid_until IS NOT NULL AND NOT public.quote_acceptance_is_open(v_q.valid_until, clock_timestamp()) THEN
    RAISE EXCEPTION 'La cotización % venció el %. Renueva la vigencia o edítala y publícala antes de registrar la aceptación.', v_q.folio, v_q.valid_until
      USING ERRCODE = 'PB041';
  END IF;

  RETURN public._contract_quote_core(p_quote_id, p_pdf_storage_path, v_actor, 'manual_staff');
END;
$fn$;

COMMENT ON FUNCTION public.contract_quote(uuid, text) IS 'doneware:n3d-contratacion:v1 · contratación manual; rechaza (PB041) una cotización pendiente vencida; ya contratada = idempotente';

DO $post$
DECLARE a record;
BEGIN
  SELECT * INTO a FROM n3d_cq_antes;
  IF has_function_privilege('anon', 'public.contract_quote(uuid,text)', 'EXECUTE') IS DISTINCT FROM a.anon_x
     OR has_function_privilege('authenticated', 'public.contract_quote(uuid,text)', 'EXECUTE') IS DISTINCT FROM a.auth_x
     OR has_function_privilege('service_role', 'public.contract_quote(uuid,text)', 'EXECUTE') IS DISTINCT FROM a.svc_x THEN
    RAISE EXCEPTION 'POSTCONDICION: cambiaron los privilegios de contract_quote';
  END IF;
  IF (SELECT proowner FROM pg_proc WHERE oid = to_regprocedure('public.contract_quote(uuid,text)')) IS DISTINCT FROM a.owner_oid THEN RAISE EXCEPTION 'POSTCONDICION: cambió el dueño de contract_quote'; END IF;
  IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)')) IS DISTINCT FROM a.core_md5 THEN
    RAISE EXCEPTION 'POSTCONDICION: cambió _contract_quote_core (no debía)';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure('public.contract_quote(uuid,text)')) THEN RAISE EXCEPTION 'POSTCONDICION: contract_quote debe ser SECURITY DEFINER'; END IF;
END
$post$;
COMMIT;
