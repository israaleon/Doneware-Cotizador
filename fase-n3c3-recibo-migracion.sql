-- =============================================================================
-- N3-C.3 — RECIBO CON DATOS CONGELADOS Y PDF GUARDADO · MIGRACIÓN
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-moneda-migracion.sql. Generado por N3-C3-local/bloque1/sql/generar_sql_recibo.mjs.
-- =============================================================================
-- Qué hace: columnas receipt_* en quotes · el núcleo contractual congela empresa, referencia al logo y formato en cada recibo NUEVO ·
--   función register_receipt_pdf (confirmación única) · disparador de protección · 2 políticas RESTRICTIVE en storage.objects que
--   impiden modificar o borrar los archivos referenciados por un recibo.
-- Qué NO hace: no rellena ni convierte recibos anteriores; no toca políticas existentes ni los archivos de Moneda.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A. PRECONDICIONES
DO $pre$
DECLARE
  v record;
  v_md5 text;
  v_n int;
BEGIN
  IF current_setting('server_version_num')::int < 150000 THEN RAISE EXCEPTION 'PRECONDICION: se requiere PostgreSQL >= 15'; END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_md5 FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)');
  IF v_md5 IS DISTINCT FROM '8c1123f02456c90969e5cba09728e2a6' AND v_md5 IS DISTINCT FROM '6c7d34ee51a088ab605c94aa95898d9d' THEN
    RAISE EXCEPTION 'PRECONDICION: el núcleo contractual no es el de Moneda (ni el de esta migración): %', coalesce(v_md5, 'no existe');
  END IF;
  IF to_regclass('public.app_config') IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta public.app_config'; END IF;
  IF to_regclass('storage.objects') IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta storage.objects'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
       AND policyname IN ('quote_documents_protect_delete', 'quote_documents_protect_update') AND permissive = 'RESTRICTIVE') <> 2 THEN
    RAISE EXCEPTION 'PRECONDICION: faltan las políticas de protección de Storage (bloque 5, migración 2)';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'quotes'
       AND policyname IN ('quotes_update_lock', 'quotes_delete_lock') AND permissive = 'RESTRICTIVE') <> 2 THEN
    RAISE EXCEPTION 'PRECONDICION: faltan quotes_update_lock / quotes_delete_lock';
  END IF;
  FOR v IN SELECT * FROM (VALUES ('public.receipt_logo_ref(jsonb)'), ('public.receipt_asset_protected(text,text)'),
                                 ('public.register_receipt_pdf(uuid,text)'), ('public.quote_receipt_guard()')) AS t(sig) LOOP
    IF to_regprocedure(v.sig) IS NOT NULL AND coalesce(obj_description(to_regprocedure(v.sig), 'pg_proc'), '') NOT LIKE 'doneware:n3c3-recibo:v1%' THEN
      RAISE EXCEPTION 'PRECONDICION: ya existe % y no pertenece a esta migración', v.sig;
    END IF;
  END LOOP;
  SELECT count(*) INTO v_n FROM pg_attribute a
   WHERE a.attrelid = 'public.quotes'::regclass AND NOT a.attisdropped AND a.attname IN ('receipt_format', 'receipt_logo', 'receipt_pdf_path', 'receipt_pdf_sha256', 'receipt_pdf_confirmed_at')
     AND coalesce(col_description(a.attrelid, a.attnum), '') NOT LIKE 'doneware:n3c3-recibo:v1%';
  IF v_n > 0 THEN RAISE EXCEPTION 'PRECONDICION: quotes ya tiene columnas receipt_* ajenas a esta migración'; END IF;
END
$pre$;

LOCK TABLE public.quotes IN SHARE ROW EXCLUSIVE MODE;

-- B. COLUMNAS (NULL en todo lo anterior: ninguna fila cambia de contenido)
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS receipt_format           smallint,
  ADD COLUMN IF NOT EXISTS receipt_logo             jsonb,
  ADD COLUMN IF NOT EXISTS receipt_pdf_path         text,
  ADD COLUMN IF NOT EXISTS receipt_pdf_sha256       text,
  ADD COLUMN IF NOT EXISTS receipt_pdf_confirmed_at timestamptz;
COMMENT ON COLUMN public.quotes.receipt_format           IS 'doneware:n3c3-recibo:v1 · NULL = recibo anterior; 1 = datos congelados al contratar';
COMMENT ON COLUMN public.quotes.receipt_logo             IS 'doneware:n3c3-recibo:v1 · estado y archivo del logo al contratar';
COMMENT ON COLUMN public.quotes.receipt_pdf_path         IS 'doneware:n3c3-recibo:v1 · PDF confirmado del recibo';
COMMENT ON COLUMN public.quotes.receipt_pdf_sha256       IS 'doneware:n3c3-recibo:v1 · huella del PDF confirmado';
COMMENT ON COLUMN public.quotes.receipt_pdf_confirmed_at IS 'doneware:n3c3-recibo:v1 · momento de la confirmación';
DO $ck$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.quotes'::regclass AND conname = 'quotes_receipt_format_ck') THEN
    ALTER TABLE public.quotes ADD CONSTRAINT quotes_receipt_format_ck CHECK (
      (receipt_format IS NULL AND receipt_logo IS NULL)
      OR (receipt_format IS NOT NULL AND receipt_format = 1 AND status = 'recibo' AND company_snapshot IS NOT NULL
          AND receipt_logo IS NOT NULL AND coalesce(receipt_logo ->> 'state', '') IN ('none', 'stored', 'unavailable')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.quotes'::regclass AND conname = 'quotes_receipt_pdf_ck') THEN
    ALTER TABLE public.quotes ADD CONSTRAINT quotes_receipt_pdf_ck CHECK (
      (receipt_pdf_path IS NULL AND receipt_pdf_sha256 IS NULL AND receipt_pdf_confirmed_at IS NULL)
      OR (receipt_format IS NOT NULL AND receipt_pdf_path IS NOT NULL AND receipt_pdf_sha256 IS NOT NULL AND receipt_pdf_confirmed_at IS NOT NULL
          AND receipt_pdf_sha256 ~ '^[0-9a-f]{64}$' AND receipt_pdf_path = 'quotes/' || id::text || '/receipt/' || receipt_pdf_sha256 || '.pdf'));
  END IF;
  COMMENT ON CONSTRAINT quotes_receipt_format_ck ON public.quotes IS 'doneware:n3c3-recibo:v1';
  COMMENT ON CONSTRAINT quotes_receipt_pdf_ck ON public.quotes IS 'doneware:n3c3-recibo:v1';
END
$ck$;
CREATE INDEX IF NOT EXISTS quotes_receipt_logo_idx ON public.quotes ((receipt_logo ->> 'bucket'), (receipt_logo ->> 'name')) WHERE receipt_logo IS NOT NULL;
CREATE INDEX IF NOT EXISTS quotes_receipt_pdf_idx ON public.quotes (receipt_pdf_path) WHERE receipt_pdf_path IS NOT NULL;

-- C. FUNCIONES
CREATE OR REPLACE FUNCTION public.receipt_logo_ref(p_company jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE
  v_path text := nullif(p_company ->> 'logo_storage_path', '');
  v_url  text := nullif(split_part(coalesce(p_company ->> 'logo_url', ''), '?', 1), '');
  o      record;
BEGIN
  IF v_path IS NOT NULL THEN
    -- copia privada publicada con la cotización: SOLO ella (nunca se cae a la dirección pública)
    SELECT s.id, s.bucket_id, s.name, s.metadata INTO o FROM storage.objects s
     WHERE s.bucket_id = 'quote_documents' AND s.name = v_path AND s.archived_at IS NULL AND NOT s.is_delete_marker;
  ELSIF v_url IS NOT NULL THEN
    -- archivo del almacén público de logos (cada subida de Ajustes usa un nombre nuevo)
    SELECT s.id, s.bucket_id, s.name, s.metadata INTO o FROM storage.objects s
     WHERE s.bucket_id = 'logos' AND s.archived_at IS NULL AND NOT s.is_delete_marker
       AND right(v_url, length('/storage/v1/object/public/logos/' || replace(s.name, ' ', '%20'))) = '/storage/v1/object/public/logos/' || replace(s.name, ' ', '%20')
     LIMIT 1;
  ELSE
    RETURN jsonb_build_object('state', 'none');
  END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('state', 'unavailable'); END IF;
  RETURN jsonb_build_object('state', 'stored', 'bucket', o.bucket_id, 'name', o.name, 'object_id', o.id,
                            'etag', o.metadata ->> 'eTag', 'size', o.metadata ->> 'size');
END
$fn$;
COMMENT ON FUNCTION public.receipt_logo_ref(jsonb) IS 'doneware:n3c3-recibo:v1 · referencia al archivo del logo al contratar (interna)';
REVOKE ALL ON FUNCTION public.receipt_logo_ref(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.receipt_asset_protected(p_bucket text, p_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT EXISTS (SELECT 1 FROM public.quotes q
                  WHERE q.receipt_logo ->> 'state' = 'stored' AND q.receipt_logo ->> 'bucket' = p_bucket AND q.receipt_logo ->> 'name' = p_name)
      OR (p_bucket = 'quote_documents' AND EXISTS (SELECT 1 FROM public.quotes q WHERE q.receipt_pdf_path = p_name))
$fn$;
COMMENT ON FUNCTION public.receipt_asset_protected(text, text) IS 'doneware:n3c3-recibo:v1 · ¿el archivo está referenciado por un recibo?';
REVOKE ALL ON FUNCTION public.receipt_asset_protected(text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.receipt_asset_protected(text, text) TO anon, authenticated, service_role;   -- las políticas se evalúan con el rol del llamador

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
      fx_usd_mxn,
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
COMMENT ON FUNCTION public._contract_quote_core(uuid,text,uuid,text) IS 'doneware:n3c3-recibo:v1 · núcleo contractual INTERNO; congela los datos del recibo (antes n3c3-moneda). Sin EXECUTE para roles de aplicación';

CREATE OR REPLACE FUNCTION public.register_receipt_pdf(p_receipt_id uuid, p_sha256 text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE
  r      public.quotes%ROWTYPE;
  v_path text;
  v_logo jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'register_receipt_pdf requiere un usuario autenticado' USING ERRCODE = 'RC010'; END IF;
  IF p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'huella no válida' USING ERRCODE = 'RC011'; END IF;
  -- bloqueo de la fila: dos registros simultáneos se serializan y el segundo ve el primero
  SELECT * INTO r FROM public.quotes WHERE id = p_receipt_id AND status = 'recibo' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'recibo no encontrado' USING ERRCODE = 'RC012'; END IF;
  IF r.receipt_format IS NULL THEN RAISE EXCEPTION 'recibo anterior: no admite PDF guardado' USING ERRCODE = 'RC013'; END IF;
  IF r.receipt_pdf_path IS NOT NULL THEN                       -- ya confirmado: nunca se reemplaza
    RETURN jsonb_build_object('newly_registered', false, 'path', r.receipt_pdf_path, 'sha256', r.receipt_pdf_sha256, 'confirmed_at', r.receipt_pdf_confirmed_at);
  END IF;
  v_logo := r.receipt_logo;
  IF v_logo ->> 'state' = 'unavailable' THEN RAISE EXCEPTION 'el logo de este recibo no está disponible' USING ERRCODE = 'RC014'; END IF;
  IF v_logo ->> 'state' = 'stored' AND NOT EXISTS (
       SELECT 1 FROM storage.objects o
        WHERE o.bucket_id = v_logo ->> 'bucket' AND o.name = v_logo ->> 'name' AND o.archived_at IS NULL AND NOT o.is_delete_marker
          AND o.id::text = v_logo ->> 'object_id'
          AND (o.metadata ->> 'eTag') IS NOT DISTINCT FROM (v_logo ->> 'etag')
          AND (o.metadata ->> 'size') IS NOT DISTINCT FROM (v_logo ->> 'size')) THEN
    RAISE EXCEPTION 'el archivo del logo cambió o falta desde la contratación' USING ERRCODE = 'RC015';
  END IF;
  v_path := 'quotes/' || r.id::text || '/receipt/' || p_sha256 || '.pdf';
  IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'quote_documents' AND o.name = v_path AND o.archived_at IS NULL AND NOT o.is_delete_marker) THEN
    RAISE EXCEPTION 'el archivo del PDF no está en el almacén' USING ERRCODE = 'RC016';
  END IF;
  UPDATE public.quotes SET receipt_pdf_path = v_path, receipt_pdf_sha256 = p_sha256, receipt_pdf_confirmed_at = now() WHERE id = r.id
    RETURNING * INTO r;
  RETURN jsonb_build_object('newly_registered', true, 'path', r.receipt_pdf_path, 'sha256', r.receipt_pdf_sha256, 'confirmed_at', r.receipt_pdf_confirmed_at);
END
$fn$;
COMMENT ON FUNCTION public.register_receipt_pdf(uuid, text) IS 'doneware:n3c3-recibo:v1 · confirma una sola vez el PDF guardado de un recibo';
REVOKE ALL ON FUNCTION public.register_receipt_pdf(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_receipt_pdf(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.quote_receipt_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $fn$        -- SECURITY INVOKER a propósito: current_user distingue app / núcleo
DECLARE
  v_old jsonb;
  v_new jsonb;
  k     text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF current_user IN ('anon', 'authenticated', 'service_role')
       AND (NEW.receipt_format IS NOT NULL OR NEW.receipt_logo IS NOT NULL OR NEW.receipt_pdf_path IS NOT NULL
            OR NEW.receipt_pdf_sha256 IS NOT NULL OR NEW.receipt_pdf_confirmed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Los datos congelados de un recibo solo los escribe la contratación' USING ERRCODE = 'RC001';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'recibo' AND OLD.receipt_format IS NULL THEN
    IF NEW.receipt_format IS NOT NULL OR NEW.receipt_logo IS NOT NULL OR NEW.receipt_pdf_path IS NOT NULL THEN
      RAISE EXCEPTION 'Un recibo anterior no se convierte al formato nuevo' USING ERRCODE = 'RC002';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.receipt_format IS NOT NULL THEN
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    FOREACH k IN ARRAY ARRAY['folio', 'status', 'related_folio', 'created_at', 'client_name', 'client_phone', 'client_email', 'client_address', 'client_snapshot', 'company_snapshot', 'items', 'discount_type', 'discount_value', 'discount', 'subtotal', 'iva', 'iva_rate', 'apply_iva', 'total', 'valid_days', 'install_time_value', 'install_time_unit', 'notes', 'quote_type', 'currency', 'fx_usd_mxn', 'receipt_format', 'receipt_logo'] LOOP
      IF (v_old -> k) IS DISTINCT FROM (v_new -> k) THEN
        RAISE EXCEPTION 'El dato congelado del recibo no puede cambiar (campo: %)', k USING ERRCODE = 'RC003';
      END IF;
    END LOOP;
    IF OLD.receipt_pdf_path IS NOT NULL
       AND (NEW.receipt_pdf_path IS DISTINCT FROM OLD.receipt_pdf_path OR NEW.receipt_pdf_sha256 IS DISTINCT FROM OLD.receipt_pdf_sha256
            OR NEW.receipt_pdf_confirmed_at IS DISTINCT FROM OLD.receipt_pdf_confirmed_at) THEN
      RAISE EXCEPTION 'El PDF confirmado de un recibo no puede reemplazarse' USING ERRCODE = 'RC004';
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;
COMMENT ON FUNCTION public.quote_receipt_guard() IS 'doneware:n3c3-recibo:v1 · protege datos congelados y PDF confirmado';
REVOKE ALL ON FUNCTION public.quote_receipt_guard() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_quote_receipt_guard ON public.quotes;
CREATE TRIGGER trg_quote_receipt_guard BEFORE INSERT OR UPDATE ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.quote_receipt_guard();

-- D. STORAGE: los archivos referenciados por un recibo no se modifican ni se borran (además de las protecciones existentes)
DROP POLICY IF EXISTS receipt_assets_protect_update ON storage.objects;
CREATE POLICY receipt_assets_protect_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO public
  USING (NOT public.receipt_asset_protected(bucket_id, name))
  WITH CHECK (NOT public.receipt_asset_protected(bucket_id, name));
DROP POLICY IF EXISTS receipt_assets_protect_delete ON storage.objects;
CREATE POLICY receipt_assets_protect_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO public
  USING (NOT public.receipt_asset_protected(bucket_id, name));

-- E. COMPROBACIÓN FINAL (si algo no es lo esperado se revierte toda la migración)
DO $post$
BEGIN
  IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)')) IS DISTINCT FROM '6c7d34ee51a088ab605c94aa95898d9d' THEN
    RAISE EXCEPTION 'POST: el cuerpo del núcleo no es el esperado';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid IN (to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)'), to_regprocedure('public.receipt_logo_ref(jsonb)'), to_regprocedure('public.quote_receipt_guard()'))
                AND a.grantee <> p.proowner) THEN
    RAISE EXCEPTION 'POST: una función interna quedó con privilegios para otros roles';
  END IF;
  IF has_function_privilege('anon', 'public.register_receipt_pdf(uuid,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.register_receipt_pdf(uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.register_receipt_pdf(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'POST: privilegios inesperados en register_receipt_pdf';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
       AND policyname IN ('receipt_assets_protect_update', 'receipt_assets_protect_delete') AND permissive = 'RESTRICTIVE') <> 2 THEN
    RAISE EXCEPTION 'POST: faltan las políticas de protección de recibos';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.quotes'::regclass AND tgname = 'trg_quote_receipt_guard' AND tgenabled = 'O') THEN
    RAISE EXCEPTION 'POST: el disparador de recibos no está habilitado';
  END IF;
END
$post$;

COMMIT;
