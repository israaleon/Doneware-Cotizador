-- =============================================================================
-- N3-H — DATOS FISCALES EN EL RECIBO · MIGRACIÓN (PROPUESTA)
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-idioma-migracion.sql (y de las migraciones posteriores).
-- =============================================================================
-- Qué hace (una sola transacción; si una comprobación falla no cambia nada):
--   Reemplaza SOLO public._contract_quote_core para que el recibo que nace al contratar congele, en su client_snapshot, la razón social, el tipo de persona, el RFC y el
--   régimen fiscal GUARDADOS con la cotización aceptada (razon_social, kind, rfc, regimen_fiscal). Hasta ahora el recibo nacía con client_snapshot NULL, así que su PDF
--   y su fila no podían mostrar esos datos. Origen: la revisión publicada (published_snapshot -> client_snapshot) o, si no la hay, la propia fila; jamás la
--   ficha actual del cliente. Sin datos fiscales en la cotización, el recibo sigue naciendo con client_snapshot NULL (idéntico a hoy).
-- Qué NO hace: no toca ninguna columna ni tabla, ni recibos existentes (siguen sin datos fiscales y se omiten en sus documentos), ni privilegios,
--   ni quote_receipt_guard (client_snapshot ya está entre los datos congelados: tras el alta no puede cambiar), ni cotizaciones, ni Storage, ni servicios.
-- Reversa: fase-n3h-recibo-fiscal-reversa.sql restaura la definición anterior. Los recibos creados mientras esta migración estuvo activa conservan su dato (congelado).
-- Orden: aplicar y verificar ANTES de desplegar el código que muestra esos datos en el PDF de recibo (el código sin la migración simplemente no los muestra).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
DECLARE
  v_oid oid := to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)');
  v_md5 text;
BEGIN
  IF current_setting('server_version_num')::int < 150000 THEN RAISE EXCEPTION 'PRECONDICION: se requiere PostgreSQL >= 15'; END IF;
  IF v_oid IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta public._contract_quote_core(uuid,text,uuid,text)'; END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 <> '96b2aa63299c37d5b4709fb05de560b8' AND NOT (v_md5 = '09081c9c36d5df34462e114c284120c9' AND coalesce(obj_description(v_oid, 'pg_proc'), '') LIKE 'doneware:n3h-recibo-fiscal:v1%') THEN
    RAISE EXCEPTION 'PRECONDICION: _contract_quote_core no es la versión esperada (md5 %). Revisar antes de continuar', v_md5;
  END IF;
  IF to_regprocedure('public.quote_receipt_guard()') IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta public.quote_receipt_guard()'; END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.quote_receipt_guard()')) !~ 'client_snapshot' THEN
    RAISE EXCEPTION 'PRECONDICION: quote_receipt_guard no protege client_snapshot; no se puede congelar el dato fiscal';
  END IF;
END
$pre$;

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
  v_company jsonb;                          -- [RECIBO]
  v_cfg jsonb;                              -- [RECIBO]
  v_src jsonb;                              -- [FISCAL]
  v_fiscal jsonb;                           -- [FISCAL]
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

    -- [RECIBO] Datos de empresa congelados con la contratación: los publicados con la cotización; si es anterior a ellos,
    -- los de Ajustes EN ESTE MOMENTO (solo los campos que el recibo imprime).
    v_company := v_quote.company_snapshot;
    IF v_company IS NULL OR jsonb_typeof(v_company) <> 'object' THEN
      SELECT to_jsonb(a) INTO v_cfg FROM public.app_config a WHERE a.id = 1;
      v_company := jsonb_build_object(
        'company_name', coalesce(v_cfg ->> 'company_name', ''),
        'phone',        coalesce(v_cfg ->> 'phone', ''),
        'email',        coalesce(v_cfg ->> 'email', ''),
        'address',      coalesce(v_cfg ->> 'address', ''),
        'logo_url',     coalesce(v_cfg ->> 'logo_url', ''),
        'source',       'app_config_al_contratar');
    END IF;

    -- [FISCAL] Datos fiscales del cliente GUARDADOS con la cotización aceptada (tipo de persona, RFC y régimen), congelados en el recibo.
    -- Salen de la revisión publicada (lo que el cliente vio y aceptó) o, si la cotización es anterior a las revisiones, de la propia fila.
    -- Nunca de la ficha actual del cliente. Si la cotización no trae ninguno, el recibo queda sin client_snapshot, igual que hasta ahora.
    v_fiscal := NULL;
    v_src := CASE WHEN jsonb_typeof(v_quote.published_snapshot -> 'client_snapshot') = 'object' THEN v_quote.published_snapshot -> 'client_snapshot'
                  WHEN jsonb_typeof(v_quote.client_snapshot) = 'object' THEN v_quote.client_snapshot END;
    IF v_src IS NOT NULL THEN
      v_fiscal := jsonb_strip_nulls(jsonb_build_object(
        'kind', CASE WHEN v_src ->> 'kind' IN ('persona', 'empresa') THEN v_src ->> 'kind' END,
        'razon_social', nullif(btrim(v_src ->> 'razon_social'), ''),
        'rfc', nullif(upper(btrim(v_src ->> 'rfc')), ''),
        'regimen_fiscal', nullif(btrim(v_src ->> 'regimen_fiscal'), '')));
      IF v_fiscal = '{}'::jsonb THEN v_fiscal := NULL; END IF;
    END IF;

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
      client_snapshot,                       -- [FISCAL]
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
      fx_usd_mxn,
      doc_lang,                              -- [IDIOMA] y en el idioma de la cotización, con sus traducciones
      doc_lang_data,
      company_snapshot,                      -- [RECIBO]
      receipt_format,
      receipt_logo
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
      v_fiscal,                              -- [FISCAL]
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
      v_quote.fx_usd_mxn,
      v_quote.doc_lang,
      v_quote.doc_lang_data,
      v_company,                             -- [RECIBO]
      1,
      public.receipt_logo_ref(v_company)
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
COMMENT ON FUNCTION public._contract_quote_core(uuid,text,uuid,text) IS 'doneware:n3h-recibo-fiscal:v1 · núcleo contractual INTERNO; el recibo congela además la razón social, el tipo de persona, el RFC y el régimen guardados con la cotización. Sin EXECUTE para roles de aplicación';

DO $post$
BEGIN
  IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)')) IS DISTINCT FROM '09081c9c36d5df34462e114c284120c9' THEN
    RAISE EXCEPTION 'POST: el cuerpo de _contract_quote_core no es el esperado';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)') AND a.grantee <> p.proowner) THEN
    RAISE EXCEPTION 'POST: _contract_quote_core quedó con privilegios para otros roles';
  END IF;
END
$post$;

COMMIT;
