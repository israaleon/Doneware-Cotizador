-- CONTRATACIÓN MANUAL — REVERSA (restaura contract_quote anterior: sin revisión de vigencia). ARCHIVO PARA REVISIÓN; no aplicado en remoto.
-- Solo si la función actual es la de esta migración. No toca datos.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $pre$
BEGIN
  IF coalesce(obj_description(to_regprocedure('public.contract_quote(uuid,text)'), 'pg_proc'), '') NOT LIKE 'doneware:n3d-contratacion:v1%' THEN
    RAISE EXCEPTION 'PRECONDICION: contract_quote no es la versión de esta migración; no se revierte';
  END IF;
END
$pre$;
CREATE OR REPLACE FUNCTION public.contract_quote(
  p_quote_id uuid,
  p_pdf_storage_path text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := auth.uid();

  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'contract_quote requiere un usuario autenticado';
  END IF;

  RETURN public._contract_quote_core(p_quote_id, p_pdf_storage_path, v_actor, 'manual_staff');
END;
$$;
COMMENT ON FUNCTION public.contract_quote(uuid, text) IS NULL;
DO $post$
BEGIN
  IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public.contract_quote(uuid,text)')) <> '490489f4465b5287ca8ab573433bbefc' THEN
    RAISE EXCEPTION 'POSTCONDICION: la función restaurada no coincide con la anterior';
  END IF;
END
$post$;
COMMIT;
