-- =============================================================================
-- N3-C.3 — RECIBO CON DATOS CONGELADOS Y PDF GUARDADO · REVERSA
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-moneda-migracion.sql. Generado por N3-C3-local/bloque1/sql/generar_sql_recibo.mjs.
-- =============================================================================
-- Restaura el núcleo contractual de Moneda y quita todo lo de esta migración.
-- SE NIEGA si existe algún recibo con formato nuevo: se perderían sus datos congelados y la referencia a sus archivos.
-- No borra archivos de Storage.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
LOCK TABLE public.quotes IN ACCESS EXCLUSIVE MODE;      -- ninguna contratación puede crear un recibo entre la comprobación y el cambio

DO $pre$
DECLARE
  v_n int;
BEGIN
  IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)')) IS DISTINCT FROM '6c7d34ee51a088ab605c94aa95898d9d' THEN
    RAISE EXCEPTION 'REVERSA ABORTADA: el núcleo contractual no es el de esta migración';
  END IF;
  SELECT count(*) INTO v_n FROM public.quotes WHERE receipt_format IS NOT NULL;
  IF v_n > 0 THEN RAISE EXCEPTION 'REVERSA ABORTADA: hay % recibos con datos congelados', v_n; END IF;
END
$pre$;

DROP POLICY IF EXISTS receipt_assets_protect_update ON storage.objects;
DROP POLICY IF EXISTS receipt_assets_protect_delete ON storage.objects;
DROP TRIGGER trg_quote_receipt_guard ON public.quotes;

CREATE OR REPLACE FUNCTION public._contract_quote_core(
  p_quote_id         uuid,
  p_pdf_storage_path text,
  p_actor_user_id    uuid,                -- [M3] antes: auth.uid() dentro del cuerpo
  p_method           text                 -- [M3] antes: constante 'manual_staff'
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_actor uuid;
  v_quote quotes%ROWTYPE;
  v_is_modern boolean;
  v_expected_path text;
  v_year text;
  v_pattern text;
  v_last_folio text;
  v_next_n int;
  v_receipt_folio text;
  v_service_type text;
  v_created_service boolean := false;
BEGIN
  v_actor := p_actor_user_id;               -- [M3]

  -- [M3] Coherencia de interfaz (no es una regla de negocio). En la vía manual el mensaje es el de contract_quote.
  IF p_method IS NULL OR p_method NOT IN ('manual_staff', 'qr_publico') THEN
    RAISE EXCEPTION '_contract_quote_core: método de contratación no permitido (%)', p_method;
  END IF;

  IF p_method = 'manual_staff' AND v_actor IS NULL THEN
    RAISE EXCEPTION 'contract_quote requiere un usuario autenticado';
  END IF;

  IF p_method = 'qr_publico' AND v_actor IS NOT NULL THEN
    RAISE EXCEPTION '_contract_quote_core: la contratación pública no puede atribuirse a un usuario autenticado';
  END IF;

  SELECT *
  INTO v_quote
  FROM quotes
  WHERE id = p_quote_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cotización % no encontrada', p_quote_id;
  END IF;

  IF v_quote.status <> 'cotizacion' THEN
    RAISE EXCEPTION
      'La fila % no es una cotización (status=%)',
      p_quote_id,
      v_quote.status;
  END IF;

  -- La idempotencia se conserva antes de validar la publicación.
  IF v_quote.lifecycle_status = 'contratado' THEN
    RETURN jsonb_build_object(
      'already_contracted', true,
      'quote_id', p_quote_id,
      'lifecycle_status', v_quote.lifecycle_status
    );
  END IF;

  IF v_quote.lifecycle_status = 'cancelado' THEN
    RAISE EXCEPTION
      'La cotización % está cancelada; no puede contratarse',
      v_quote.folio;
  END IF;

  -- Compatibilidad con cotizaciones anteriores a Fase 5.
  v_is_modern := v_quote.company_snapshot IS NOT NULL;

  IF NOT v_is_modern
     AND v_quote.content_revision IS NOT NULL THEN
    RAISE EXCEPTION
      'Inconsistencia: la cotización % tiene content_revision pero no es moderna (sin company_snapshot); no puede contratarse',
      v_quote.folio;
  END IF;

  IF v_is_modern
     AND v_quote.content_revision IS NOT NULL THEN

    -- La revisión publicada en la DB es la autoridad.
    v_expected_path :=
      'quotes/' || p_quote_id::text ||
      '/revisions/' || v_quote.content_revision::text || '.pdf';

    IF v_quote.pdf_storage_path IS NULL
       OR btrim(v_quote.pdf_storage_path) = '' THEN
      RAISE EXCEPTION
        'Inconsistencia: la cotización % tiene content_revision % pero no tiene pdf_storage_path publicado',
        v_quote.folio,
        v_quote.content_revision;
    END IF;

    IF v_quote.published_snapshot IS NULL
       OR jsonb_typeof(v_quote.published_snapshot) <> 'object' THEN
      RAISE EXCEPTION
        'Inconsistencia: la cotización % tiene content_revision % pero no tiene published_snapshot válido',
        v_quote.folio,
        v_quote.content_revision;
    END IF;

    IF v_quote.pdf_storage_path <> v_expected_path THEN
      RAISE EXCEPTION
        'Inconsistencia: pdf_storage_path (%) no corresponde a la revisión publicada; se esperaba %',
        v_quote.pdf_storage_path,
        v_expected_path;
    END IF;

    IF p_pdf_storage_path IS NOT NULL
       AND p_pdf_storage_path <> v_expected_path THEN
      RAISE EXCEPTION
        'p_pdf_storage_path (%) no coincide con la revisión publicada de la cotización (esperada %)',
        p_pdf_storage_path,
        v_expected_path;
    END IF;

  ELSIF v_is_modern THEN

    -- Fase 6.7C-1.2:
    -- Una cotización moderna sin revisión publicada no es contratable.
    RAISE EXCEPTION
      'Cotización moderna no publicada: la cotización % no tiene content_revision (no existe una publicación 6.7 válida); ábrela y guárdala para publicar su primera revisión antes de contratarla',
      v_quote.folio;

  END IF;

  -- La contratación nunca modifica el PDF publicado.
  UPDATE quotes
  SET
    contracted = true,
    lifecycle_status = 'contratado'
  WHERE id = p_quote_id;

  -- Recibo.
  IF EXISTS (
    SELECT 1
    FROM quotes
    WHERE status = 'recibo'
      AND related_folio = v_quote.folio
  ) THEN

    SELECT folio
    INTO v_receipt_folio
    FROM quotes
    WHERE status = 'recibo'
      AND related_folio = v_quote.folio
    LIMIT 1;

  ELSE

    PERFORM pg_advisory_xact_lock(
      hashtext('cotizador:receipt_folio')::bigint
    );

    v_year := extract(year from now())::text;
    v_pattern := 'REC-' || v_year || '-%';

    SELECT folio
    INTO v_last_folio
    FROM quotes
    WHERE status = 'recibo'
      AND folio LIKE v_pattern
    ORDER BY folio DESC
    LIMIT 1;

    v_next_n :=
      COALESCE(
        (regexp_match(v_last_folio, '-(\d+)$'))[1]::int,
        0
      ) + 1;

    v_receipt_folio :=
      'REC-' || v_year || '-' || lpad(v_next_n::text, 4, '0');

    INSERT INTO quotes (
      folio,
      status,
      receipt_status,
      related_folio,
      client_name,
      client_phone,
      client_email,
      client_address,
      client_id,
      items,
      discount_type,
      discount_value,
      notes,
      valid_days,
      subtotal,
      discount,
      iva,
      iva_rate,
      apply_iva,
      total,
      currency,                              -- [N3C3] el recibo nace en la moneda de la cotización
      fx_usd_mxn
    ) VALUES (
      v_receipt_folio,
      'recibo',
      'vigente',
      v_quote.folio,
      v_quote.client_name,
      v_quote.client_phone,
      v_quote.client_email,
      v_quote.client_address,
      v_quote.client_id,
      v_quote.items,
      v_quote.discount_type,
      v_quote.discount_value,
      v_quote.notes,
      v_quote.valid_days,
      v_quote.subtotal,
      v_quote.discount,
      v_quote.iva,
      v_quote.iva_rate,
      v_quote.apply_iva,
      v_quote.total,
      v_quote.currency,
      v_quote.fx_usd_mxn
    );

  END IF;

  -- Servicio inicial.
  IF v_quote.requires_service
     AND NOT EXISTS (
       SELECT 1
       FROM services
       WHERE quote_id = p_quote_id
         AND origin = 'contratacion'
     ) THEN

    v_service_type := CASE
      WHEN v_quote.quote_type = 'instalacion' THEN 'Instalación'
      WHEN v_quote.quote_type = 'servicio' THEN 'Servicio'
      WHEN v_quote.quote_type = 'venta' THEN 'Servicio asociado a venta'
      ELSE 'Servicio'
    END;

    INSERT INTO services (
      quote_id,
      client_id,
      service_type,
      address,
      origin,
      status
    ) VALUES (
      p_quote_id,
      v_quote.client_id,
      v_service_type,
      COALESCE(
        NULLIF(v_quote.service_address, ''),
        v_quote.client_address,
        ''
      ),
      'contratacion',
      'pendiente_agendar'
    );

    v_created_service := true;
  END IF;

  -- Auditoría.
  INSERT INTO audit_log (
    entity_type,
    entity_id,
    event_type,
    actor_user_id,
    detail
  )
  VALUES (
    'quote',
    p_quote_id,
    'quote_contracted',
    v_actor,
    jsonb_build_object(
      'method', p_method,                   -- [M3] antes: 'manual_staff'
      'folio', v_quote.folio,
      'is_modern', v_is_modern
    )
  );

  RETURN jsonb_build_object(
    'already_contracted', false,
    'quote_id', p_quote_id,
    'receipt_folio', v_receipt_folio,
    'created_service', v_created_service
  );
END;
$fn$;
COMMENT ON FUNCTION public._contract_quote_core(uuid,text,uuid,text) IS 'doneware:n3c3-moneda:v1 · núcleo contractual INTERNO; el recibo hereda la moneda (antes bloque5-03). Sin EXECUTE para roles de aplicación';

DROP FUNCTION public.register_receipt_pdf(uuid, text);
DROP FUNCTION public.quote_receipt_guard();
DROP FUNCTION public.receipt_asset_protected(text, text);
DROP FUNCTION public.receipt_logo_ref(jsonb);
DROP INDEX public.quotes_receipt_logo_idx;
DROP INDEX public.quotes_receipt_pdf_idx;
ALTER TABLE public.quotes
  DROP CONSTRAINT quotes_receipt_pdf_ck,
  DROP CONSTRAINT quotes_receipt_format_ck,
  DROP COLUMN receipt_pdf_confirmed_at,
  DROP COLUMN receipt_pdf_sha256,
  DROP COLUMN receipt_pdf_path,
  DROP COLUMN receipt_logo,
  DROP COLUMN receipt_format;

DO $post$
BEGIN
  IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)')) IS DISTINCT FROM '8c1123f02456c90969e5cba09728e2a6' THEN
    RAISE EXCEPTION 'POST: el núcleo restaurado no es el de Moneda';
  END IF;
END
$post$;

COMMIT;
