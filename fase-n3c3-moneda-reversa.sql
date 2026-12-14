-- =============================================================================
-- N3-C.3 — MONEDA MXN / USD · REVERSA
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Generado por N3-C3-local/lab-sql/generar_sql.mjs a partir de los cuerpos vigentes (bloque 5, migraciones 1, 3 y 4).
-- =============================================================================
-- Restaura las funciones anteriores (texto de las migraciones 1, 3 y 4) y quita las columnas de moneda.
-- SE NIEGA si existe alguna cotización o recibo en USD: quitar la moneda convertiría esos importes en pesos.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
LOCK TABLE public.quotes IN ACCESS EXCLUSIVE MODE;

DO $pre$
DECLARE
  v record;
  v_n int;
BEGIN
  FOR v IN SELECT * FROM (VALUES
      ('public.quote_protected_columns()','86d319d46906e9849dbc0a351a900718'),
      ('public.quote_publication_guard()','b1484004afdcc35677eb5632cf59b5b6'),
      ('public.quote_public_doc(jsonb,timestamptz)','964ae74526848a218669b0a16f6f832b'),
      ('public.quote_publication_divergence(uuid)','0cb1f2e23d7c0007f4a2e681822e598f'),
      ('public._contract_quote_core(uuid,text,uuid,text)','8c1123f02456c90969e5cba09728e2a6')
  ) AS t(sig, actual) LOOP
    IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure(v.sig)) IS DISTINCT FROM v.actual THEN
      RAISE EXCEPTION 'REVERSA ABORTADA: % no es la versión de N3-C.3', v.sig;
    END IF;
  END LOOP;
  SELECT count(*) INTO v_n FROM public.quotes WHERE currency <> 'MXN';
  IF v_n > 0 THEN RAISE EXCEPTION 'REVERSA ABORTADA: hay % cotizaciones o recibos en USD', v_n; END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.quote_protected_columns() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT ARRAY['folio','created_at','client_id','client_name','client_phone','client_email','client_address','client_snapshot',
    'company_snapshot','items','discount_type','discount_value','discount','subtotal','iva','iva_rate','apply_iva','total',
    'valid_days','install_time_value','install_time_unit','notes','quote_type','requires_service','service_address',
    'published_snapshot','pdf_storage_path']::text[]
$$;
COMMENT ON FUNCTION public.quote_protected_columns() IS 'doneware:bloque5-01:v1 · campos protegidos del contenido publicado';

CREATE OR REPLACE FUNCTION public.quote_publication_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE
  v_key   text;
  v_old   jsonb;
  v_new   jsonb;
  v_snap  jsonb;
  v_rec   jsonb;
  v_extra text[];
  v_path  text;
  v_logo  text;
  v_obj   record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.content_revision IS NOT NULL OR NEW.published_snapshot IS NOT NULL THEN
      RAISE EXCEPTION 'Una cotización no puede nacer publicada (content_revision y published_snapshot deben ser NULL al insertar)' USING ERRCODE = 'PB001';
    END IF;
    RETURN NULL;
  END IF;

  -- UPDATE ---------------------------------------------------------------
  IF OLD.content_revision IS NULL AND NEW.content_revision IS NULL THEN
    IF NEW.published_snapshot IS DISTINCT FROM OLD.published_snapshot THEN
      RAISE EXCEPTION 'published_snapshot solo puede cambiar al publicar una revisión' USING ERRCODE = 'PB002';
    END IF;
    RETURN NULL;                         -- sin publicar / legacy / recibos: comportamiento sin cambios
  END IF;

  IF NEW.content_revision IS NULL THEN
    RAISE EXCEPTION 'Una cotización publicada no puede despublicarse' USING ERRCODE = 'PB003';
  END IF;

  v_old := to_jsonb(OLD);
  v_new := to_jsonb(NEW);

  -- R-a: misma revisión => contenido publicado inmutable mientras la cotización sea precontractual.
  IF NEW.content_revision IS NOT DISTINCT FROM OLD.content_revision THEN
    IF OLD.status = 'cotizacion' AND OLD.lifecycle_status = 'cotizacion' THEN
      FOREACH v_key IN ARRAY public.quote_protected_columns() LOOP
        IF (v_old -> v_key) IS DISTINCT FROM (v_new -> v_key) THEN
          RAISE EXCEPTION 'El contenido publicado no puede cambiar sin publicar una nueva revisión (campo: %)', v_key USING ERRCODE = 'PB004';
        END IF;
      END LOOP;
    END IF;
    RETURN NULL;
  END IF;

  -- R-b: la revisión cambia (OLD.content_revision puede ser NULL = primera publicación).
  IF NOT (OLD.status = 'cotizacion' AND OLD.lifecycle_status = 'cotizacion'
          AND NEW.status = 'cotizacion' AND NEW.lifecycle_status = 'cotizacion') THEN
    RAISE EXCEPTION 'Solo una cotización precontractual puede publicar una revisión' USING ERRCODE = 'PB005';
  END IF;

  IF EXISTS (SELECT 1 FROM public.quote_revisions r WHERE r.quote_id = NEW.id AND r.content_revision = NEW.content_revision) THEN
    RAISE EXCEPTION 'La revisión % ya fue registrada: una revisión nunca se reutiliza', NEW.content_revision USING ERRCODE = 'PB006';
  END IF;
  IF EXISTS (SELECT 1 FROM public.quote_revision_tombstones t WHERE t.quote_id = NEW.id AND t.content_revision = NEW.content_revision) THEN
    RAISE EXCEPTION 'La revisión % fue descartada y no puede publicarse', NEW.content_revision USING ERRCODE = 'PB007';
  END IF;

  v_path := 'quotes/' || NEW.id::text || '/revisions/' || NEW.content_revision::text || '.pdf';
  IF NEW.pdf_storage_path IS DISTINCT FROM v_path THEN
    RAISE EXCEPTION 'pdf_storage_path debe ser la ruta de la revisión (%)', v_path USING ERRCODE = 'PB008';
  END IF;

  v_snap := NEW.published_snapshot;
  IF v_snap IS NULL OR jsonb_typeof(v_snap) <> 'object' OR (v_snap ->> 'snapshot_version') IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'published_snapshot debe ser un objeto con snapshot_version = 1' USING ERRCODE = 'PB009';
  END IF;
  SELECT array_agg(k) INTO v_extra FROM jsonb_object_keys(v_snap) k WHERE k <> ALL (public.quote_snapshot_fields() || ARRAY['snapshot_version']);
  IF v_extra IS NOT NULL THEN
    RAISE EXCEPTION 'published_snapshot contiene claves no permitidas: %', v_extra USING ERRCODE = 'PB009';
  END IF;
  FOREACH v_key IN ARRAY public.quote_snapshot_fields() LOOP
    IF NOT (v_snap ? v_key) THEN
      RAISE EXCEPTION 'published_snapshot no contiene la clave %', v_key USING ERRCODE = 'PB009';
    END IF;
  END LOOP;

  -- el snapshot, convertido a los TIPOS de las columnas, debe ser igual a la fila final
  v_rec := to_jsonb(jsonb_populate_record(NULL::public.quotes, v_snap));
  FOREACH v_key IN ARRAY public.quote_snapshot_fields() LOOP
    IF (v_rec -> v_key) IS DISTINCT FROM (v_new -> v_key) THEN
      RAISE EXCEPTION 'published_snapshot no coincide con la fila en el campo %', v_key USING ERRCODE = 'PB010';
    END IF;
  END LOOP;
  -- client_id NO forma parte del snapshot. Si client_snapshot.client_id es nulo (flujo «Nuevo cliente», 4 de las 7 publicaciones actuales)
  -- no hay contradicción; solo se rechaza si el snapshot declara OTRO cliente.
  IF ((v_snap -> 'client_snapshot') ->> 'client_id') IS NOT NULL
     AND (v_new ->> 'client_id') IS DISTINCT FROM ((v_snap -> 'client_snapshot') ->> 'client_id') THEN
    RAISE EXCEPTION 'client_id contradice client_snapshot.client_id' USING ERRCODE = 'PB010';
  END IF;

  -- el PDF (y la copia del logo, si el snapshot la declara) deben existir en Storage ANTES de publicar
  SELECT o.metadata, o.created_at INTO v_obj FROM storage.objects o WHERE o.bucket_id = 'quote_documents' AND o.name = v_path AND o.archived_at IS NULL AND NOT o.is_delete_marker LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El PDF de la revisión no existe en Storage (%)', v_path USING ERRCODE = 'PB011';
  END IF;
  v_logo := (v_snap -> 'company_snapshot') ->> 'logo_storage_path';
  IF v_logo IS NOT NULL AND v_logo <> '' THEN
    IF v_logo <> 'quotes/' || NEW.id::text || '/revisions/' || NEW.content_revision::text || '.logo' THEN
      RAISE EXCEPTION 'logo_storage_path no es la copia del logo de esta revisión' USING ERRCODE = 'PB012';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'quote_documents' AND o.name = v_logo AND o.archived_at IS NULL AND NOT o.is_delete_marker) THEN
      RAISE EXCEPTION 'La copia del logo no existe en Storage (%)', v_logo USING ERRCODE = 'PB011';
    END IF;
  END IF;

  -- bitácora (misma transacción que la publicación)
  IF OLD.content_revision IS NOT NULL THEN
    UPDATE public.quote_revisions SET superseded_at = now(), superseded_by = NEW.content_revision
     WHERE quote_id = NEW.id AND content_revision = OLD.content_revision AND superseded_at IS NULL AND origin <> 'backfill_unverified';
    IF NOT EXISTS (SELECT 1 FROM public.quote_revisions WHERE quote_id = NEW.id AND content_revision = OLD.content_revision) THEN
      INSERT INTO public.quote_revisions (quote_id, content_revision, pdf_storage_path, origin, superseded_at, superseded_by)
      VALUES (NEW.id, OLD.content_revision, OLD.pdf_storage_path, 'backfill_unverified', NULL, NULL);
    END IF;
  END IF;
  INSERT INTO public.quote_revisions (quote_id, content_revision, pdf_storage_path, origin, published_at, snapshot_sha256, pdf_etag, pdf_size, object_created_at)
  VALUES (NEW.id, NEW.content_revision, NEW.pdf_storage_path, 'trigger', now(),
          encode(sha256(convert_to(NEW.published_snapshot::text, 'UTF8')), 'hex'),
          v_obj.metadata ->> 'eTag', NULLIF(v_obj.metadata ->> 'size', '')::bigint, v_obj.created_at);
  RETURN NULL;
END
$fn$;
COMMENT ON FUNCTION public.quote_publication_guard() IS 'doneware:bloque5-01:v1 · trigger de integridad de publicación';

CREATE OR REPLACE FUNCTION public.quote_public_doc(p_snapshot jsonb, p_created_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT jsonb_build_object(
      'folio', p_snapshot -> 'folio',
      'created_at', to_char((timezone('America/Mexico_City', p_created_at))::date, 'YYYY-MM-DD'),
      'company', jsonb_build_object(
          'company_name', p_snapshot -> 'company_snapshot' -> 'company_name', 'phone', p_snapshot -> 'company_snapshot' -> 'phone',
          'email', p_snapshot -> 'company_snapshot' -> 'email', 'address', p_snapshot -> 'company_snapshot' -> 'address',
          'website', p_snapshot -> 'company_snapshot' -> 'website', 'terms', p_snapshot -> 'company_snapshot' -> 'terms'),
      'client', jsonb_build_object('name', p_snapshot -> 'client_name'),
      'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', e -> 'name', 'unit', e -> 'unit', 'qty', e -> 'qty', 'price', e -> 'price', 'subtotal', e -> 'subtotal') ORDER BY o)
                           FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_snapshot -> 'items') = 'array' THEN p_snapshot -> 'items' ELSE '[]'::jsonb END) WITH ORDINALITY AS t(e, o)), '[]'::jsonb),
      'discount_type', p_snapshot -> 'discount_type', 'discount_value', p_snapshot -> 'discount_value', 'discount', p_snapshot -> 'discount',
      'subtotal', p_snapshot -> 'subtotal', 'iva_rate', p_snapshot -> 'iva_rate', 'apply_iva', p_snapshot -> 'apply_iva', 'iva', p_snapshot -> 'iva', 'total', p_snapshot -> 'total',
      'install_time_value', p_snapshot -> 'install_time_value', 'install_time_unit', p_snapshot -> 'install_time_unit', 'notes', p_snapshot -> 'notes',
      'quote_type', p_snapshot -> 'quote_type', 'requires_service', p_snapshot -> 'requires_service')
    || CASE WHEN (p_snapshot -> 'requires_service') = 'true'::jsonb THEN jsonb_build_object('service_address', p_snapshot -> 'service_address') ELSE '{}'::jsonb END
$fn$;
COMMENT ON FUNCTION public.quote_public_doc(jsonb, timestamptz)            IS 'doneware:bloque5-04:v1 · interna: documento público (lista blanca) a partir del snapshot publicado';

CREATE OR REPLACE FUNCTION public.quote_publication_divergence(p_quote_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE
  q       public.quotes%ROWTYPE;
  v_snap  jsonb;
  v_row   jsonb;
  v_rec   jsonb;
  v_key   text;
  v_path  text;
  v_logo  text;
  v_led   record;
BEGIN
  SELECT * INTO q FROM public.quotes WHERE id = p_quote_id;
  IF NOT FOUND THEN RETURN 'quote_missing'; END IF;
  IF q.content_revision IS NULL THEN RETURN 'no_revision'; END IF;
  IF q.company_snapshot IS NULL THEN RETURN 'not_modern'; END IF;
  IF q.valid_until IS NULL THEN RETURN 'no_valid_until'; END IF;
  v_path := 'quotes/' || q.id::text || '/revisions/' || q.content_revision::text || '.pdf';
  IF q.pdf_storage_path IS DISTINCT FROM v_path THEN RETURN 'path'; END IF;

  v_snap := q.published_snapshot;
  IF v_snap IS NULL OR jsonb_typeof(v_snap) <> 'object' OR (v_snap ->> 'snapshot_version') IS DISTINCT FROM '1' THEN RETURN 'snapshot_shape'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_snap) k WHERE k <> ALL (public.quote_snapshot_fields() || ARRAY['snapshot_version'])) THEN RETURN 'snapshot_shape'; END IF;
  FOREACH v_key IN ARRAY public.quote_snapshot_fields() LOOP
    IF NOT (v_snap ? v_key) THEN RETURN 'snapshot_shape'; END IF;
  END LOOP;

  BEGIN
    v_rec := to_jsonb(jsonb_populate_record(NULL::public.quotes, v_snap));
  EXCEPTION WHEN OTHERS THEN
    RETURN 'snapshot_shape';
  END;
  v_row := to_jsonb(q);
  FOREACH v_key IN ARRAY public.quote_snapshot_fields() LOOP
    IF (v_rec -> v_key) IS DISTINCT FROM (v_row -> v_key) THEN RETURN 'snapshot_mismatch:' || v_key; END IF;
  END LOOP;
  IF ((v_snap -> 'client_snapshot') ->> 'client_id') IS NOT NULL
     AND (v_row ->> 'client_id') IS DISTINCT FROM ((v_snap -> 'client_snapshot') ->> 'client_id') THEN RETURN 'snapshot_mismatch:client_id'; END IF;

  SELECT r.origin, r.superseded_at, r.pdf_storage_path, r.snapshot_sha256 INTO v_led
    FROM public.quote_revisions r WHERE r.quote_id = q.id AND r.content_revision = q.content_revision;
  IF NOT FOUND OR v_led.origin NOT IN ('trigger', 'backfill_current') OR v_led.superseded_at IS NOT NULL OR v_led.pdf_storage_path IS DISTINCT FROM v_path THEN RETURN 'ledger'; END IF;
  IF v_led.snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(v_snap::text, 'UTF8')), 'hex') THEN RETURN 'hash'; END IF;
  IF EXISTS (SELECT 1 FROM public.quote_revision_tombstones t WHERE t.quote_id = q.id AND t.content_revision = q.content_revision) THEN RETURN 'tombstone'; END IF;

  IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'quote_documents' AND o.name = v_path AND o.archived_at IS NULL AND NOT o.is_delete_marker) THEN RETURN 'pdf_missing'; END IF;
  v_logo := (v_snap -> 'company_snapshot') ->> 'logo_storage_path';
  IF v_logo IS NOT NULL AND v_logo <> '' THEN
    IF v_logo <> 'quotes/' || q.id::text || '/revisions/' || q.content_revision::text || '.logo' THEN RETURN 'logo'; END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'quote_documents' AND o.name = v_logo AND o.archived_at IS NULL AND NOT o.is_delete_marker) THEN RETURN 'logo'; END IF;
  END IF;
  RETURN NULL;
END
$fn$;
COMMENT ON FUNCTION public.quote_publication_divergence(uuid)              IS 'doneware:bloque5-04:v1 · interna: NULL si la publicación vigente es coherente; si no, código de motivo (solo servidor)';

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
      total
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
      v_quote.total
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
COMMENT ON FUNCTION public._contract_quote_core(uuid, text, uuid, text) IS 'doneware:bloque5-03:v1 · núcleo contractual INTERNO (copia del cuerpo desplegado de contract_quote con actor y método por parámetro). Sin EXECUTE para PUBLIC/anon/authenticated/service_role: solo lo invocan funciones SECURITY DEFINER del mismo propietario.';

DROP TRIGGER trg_quote_usd_publication_gate ON public.quotes;
DROP FUNCTION public.quote_usd_publication_gate();
DROP FUNCTION public.quote_usd_publishing_enabled();
DROP TABLE public.quote_currency_switch;
DROP FUNCTION public.quote_snapshot_fields_for(text);
ALTER TABLE public.quotes DROP CONSTRAINT quotes_currency_ck;
ALTER TABLE public.quotes DROP COLUMN currency, DROP COLUMN fx_usd_mxn, DROP COLUMN discount_fx;

DO $post$
DECLARE v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES
      ('public.quote_protected_columns()','7bda9c05277081a3c63ae840bec36689'),
      ('public.quote_publication_guard()','2a34a2f28ce858debd18113910f90942'),
      ('public.quote_public_doc(jsonb,timestamptz)','9ceb7502db89b78132cb3e91f4caace0'),
      ('public.quote_publication_divergence(uuid)','37a204d17ecf26493c5164dd8b0d3bd4'),
      ('public._contract_quote_core(uuid,text,uuid,text)','645218061390fc404fc5133a736acb69')
  ) AS t(sig, antes) LOOP
    IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure(v.sig)) IS DISTINCT FROM v.antes THEN
      RAISE EXCEPTION 'REVERSA ABORTADA: % no quedó como antes', v.sig;
    END IF;
  END LOOP;
END
$post$;

COMMIT;
