-- =============================================================================
-- COTIZACIÓN RENOVADA — MIGRACIÓN
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-idioma-migracion.sql, fase-n3d-vigencia-migracion.sql y fase-n3d-contratacion-vencida-migracion.sql.
-- Generado por N3-C3-local/renovacion/sql/generar_sql_renovacion.cjs.
-- Qué hace (una sola transacción; si una comprobación falla no cambia nada):
--   1) quotes.renewal (jsonb, nulo): marca de la revisión renovada o actualizada { kind, updated_on, valid_until, previous_valid_until [, renewed_on] }. Protegida igual que el resto del contenido publicado.
--   2) published_snapshot admite la clave OPCIONAL renewal (las publicaciones existentes no cambian ni se reescriben).
--   3) El documento público muestra updated_on y valid_until (y renewed_on en una actualización); el tipo queda interno.
--   4) quote_today_mx(): «hoy» de la base en Ciudad de México, para calcular la vigencia nueva sin depender del navegador.
--   5) Disparador quote_renewal_gate (PB042): fecha de hoy del servidor y vencimiento calculado por la base; una renovación amplía la vigencia, una
--      actualización no la amplía, y el antecedente de una renovación no se puede quitar.
--   6) app_config: nueve plantillas NUEVAS (correo y WhatsApp; solo vigencia / contenido y vigencia / actualización). Las de primer envío no se tocan.
-- Orden: aplicar y verificar ANTES de desplegar el código.
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A. PRECONDICIONES (cuerpo actual esperado, o ya el de esta migración)
DO $pre$
DECLARE v record; v_md5 text;
BEGIN
  IF to_regprocedure('public.quote_validity_publication_gate()') IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta fase-n3d-vigencia-migracion.sql'; END IF;
  FOR v IN SELECT * FROM (VALUES
      ('public.quote_protected_columns()', 'a0f45692970aa3cf49b8a557dc7715f3', 'b6b4d8bc617b216ff42b3ae20a7b4d0f'),
      ('public.quote_publication_guard()', '061a9386cbe1d3a7d818b44dca166b65', '9e2e673edcdd4ecaefaaa8adaf345a73'),
      ('public.quote_public_doc(jsonb,timestamptz)', '9beac4f5263d319d99032e94ae84b2b5', '272d01c4b8b2becf6eff555cae900aaf'),
      ('public.quote_publication_divergence(uuid)', '8366de7f8da4bd48ca744dd8ce5882a6', 'bbc151a6c62b4819f7b0e96106ff07f1')
  ) AS t(sig, antes, despues) LOOP
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_md5 FROM pg_proc WHERE oid = to_regprocedure(v.sig);
    IF v_md5 IS DISTINCT FROM v.antes AND v_md5 IS DISTINCT FROM v.despues THEN
      RAISE EXCEPTION 'PRECONDICION: % no es la versión esperada (md5 %). Revisar antes de continuar', v.sig, v_md5;
    END IF;
  END LOOP;
END
$pre$;

-- Foto del resultado de las publicaciones existentes (debe ser idéntico al terminar).
CREATE TEMP TABLE n3e_antes ON COMMIT DROP AS
  SELECT q.id, public.quote_publication_divergence(q.id) AS motivo, md5(public.quote_public_doc(q.published_snapshot, q.created_at)::text) AS doc
    FROM public.quotes q WHERE q.content_revision IS NOT NULL;

-- B. Columnas
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS renewal jsonb;
COMMENT ON COLUMN public.quotes.renewal IS 'doneware:n3e-renovacion:v1 · marca de la revisión renovada vigente (nulo = no es una renovación)';
ALTER TABLE public.app_config ADD COLUMN IF NOT EXISTS renewal_email_subject_template text DEFAULT 'Renovamos la vigencia de tu cotización {folio}';
ALTER TABLE public.app_config ADD COLUMN IF NOT EXISTS renewal_email_body_template text DEFAULT 'Renovamos la vigencia de tu cotización {folio}. Ahora puedes aceptarla hasta el {fecha_vencimiento}. Revisa la versión vigente y, si estás de acuerdo, acéptala aquí: {link}';
ALTER TABLE public.app_config ADD COLUMN IF NOT EXISTS renewal_whatsapp_template text DEFAULT 'Renovamos la vigencia de tu cotización {folio}. Ahora puedes aceptarla hasta el {fecha_vencimiento}. Revisa la versión vigente y, si estás de acuerdo, acéptala aquí: {link}';
ALTER TABLE public.app_config ADD COLUMN IF NOT EXISTS renewal_content_email_subject_template text DEFAULT 'Actualizamos tu cotización {folio}: vigente hasta el {fecha_vencimiento}';
ALTER TABLE public.app_config ADD COLUMN IF NOT EXISTS renewal_content_email_body_template text DEFAULT 'Actualizamos tu cotización {folio} y renovamos su vigencia hasta el {fecha_vencimiento}. Revisa los conceptos, importes y condiciones de esta versión antes de aceptarla: {link}';
ALTER TABLE public.app_config ADD COLUMN IF NOT EXISTS renewal_content_whatsapp_template text DEFAULT 'Actualizamos tu cotización {folio} y renovamos su vigencia hasta el {fecha_vencimiento}. Revisa los conceptos, importes y condiciones de esta versión antes de aceptarla: {link}';
ALTER TABLE public.app_config ADD COLUMN IF NOT EXISTS renewal_update_email_subject_template text DEFAULT 'Actualizamos tu cotización {folio}';
ALTER TABLE public.app_config ADD COLUMN IF NOT EXISTS renewal_update_email_body_template text DEFAULT 'Actualizamos tu cotización {folio}. Su fecha de vencimiento es el {fecha_vencimiento}. Revisa los conceptos, importes y condiciones de esta versión antes de aceptarla: {link}';
ALTER TABLE public.app_config ADD COLUMN IF NOT EXISTS renewal_update_whatsapp_template text DEFAULT 'Actualizamos tu cotización {folio}. Su fecha de vencimiento es el {fecha_vencimiento}. Revisa los conceptos, importes y condiciones de esta versión antes de aceptarla: {link}';

-- C. Fecha de hoy del servidor
CREATE OR REPLACE FUNCTION public.quote_today_mx() RETURNS date
LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
  SELECT (timezone('America/Mexico_City', clock_timestamp()))::date
$$;
COMMENT ON FUNCTION public.quote_today_mx() IS 'doneware:n3e-renovacion:v1 · hoy en Ciudad de México según el reloj de la base';
REVOKE ALL ON FUNCTION public.quote_today_mx() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quote_today_mx() TO authenticated;

-- D. Contenido protegido, integridad y documento público
CREATE OR REPLACE FUNCTION public.quote_protected_columns() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT ARRAY['folio','created_at','client_id','client_name','client_phone','client_email','client_address','client_snapshot',
    'company_snapshot','items','discount_type','discount_value','discount','subtotal','iva','iva_rate','apply_iva','total',
    'valid_days','install_time_value','install_time_unit','notes','quote_type','requires_service','service_address',
    'published_snapshot','pdf_storage_path','currency','fx_usd_mxn','discount_fx','doc_lang','doc_lang_data','renewal']::text[]
$$;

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
  v_fields text[];                       -- [N3C3] claves exactas según la versión del snapshot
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
  IF v_snap IS NOT NULL AND jsonb_typeof(v_snap) = 'object' THEN          -- [N3C3]
    v_fields := public.quote_snapshot_fields_for(v_snap ->> 'snapshot_version');
  END IF;
  IF v_fields IS NULL THEN
    RAISE EXCEPTION 'published_snapshot debe ser un objeto con snapshot_version 1 (MXN, español) o 2 (USD, español)' USING ERRCODE = 'PB009';
  END IF;
  IF v_snap ? 'renewal' THEN                                                          -- [RENOVACION] clave opcional: solo las revisiones renovadas
    IF jsonb_typeof(v_snap -> 'renewal') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'published_snapshot.renewal debe ser un objeto' USING ERRCODE = 'PB009';
    END IF;
    v_fields := v_fields || ARRAY['renewal']::text[];
  ELSIF NEW.renewal IS NOT NULL THEN
    RAISE EXCEPTION 'published_snapshot no coincide con la fila en el campo renewal' USING ERRCODE = 'PB010';
  END IF;
  IF v_snap ->> 'snapshot_version' = '3' THEN                                          -- [IDIOMA] la traducción automática quedó diferida: NO se admiten revisiones NUEVAS en inglés (las históricas se conservan)
    RAISE EXCEPTION 'Las versiones nuevas se publican solo en español por ahora; no se admite publicar en inglés' USING ERRCODE = 'PB030';
  ELSE
    IF NEW.currency IS DISTINCT FROM (CASE v_snap ->> 'snapshot_version' WHEN '2' THEN 'USD' ELSE 'MXN' END) THEN   -- [N3C3]
      RAISE EXCEPTION 'published_snapshot no coincide con la fila en el campo currency' USING ERRCODE = 'PB010';
    END IF;
    IF NEW.doc_lang IS DISTINCT FROM 'es' OR NEW.doc_lang_data IS NOT NULL THEN             -- [IDIOMA] las versiones 1 y 2 son siempre en español
      RAISE EXCEPTION 'published_snapshot no coincide con la fila en el campo doc_lang' USING ERRCODE = 'PB010';
    END IF;
  END IF;
  SELECT array_agg(k) INTO v_extra FROM jsonb_object_keys(v_snap) k WHERE k <> ALL (v_fields || ARRAY['snapshot_version']);
  IF v_extra IS NOT NULL THEN
    RAISE EXCEPTION 'published_snapshot contiene claves no permitidas: %', v_extra USING ERRCODE = 'PB009';
  END IF;
  FOREACH v_key IN ARRAY v_fields LOOP
    IF NOT (v_snap ? v_key) THEN
      RAISE EXCEPTION 'published_snapshot no contiene la clave %', v_key USING ERRCODE = 'PB009';
    END IF;
  END LOOP;

  -- el snapshot, convertido a los TIPOS de las columnas, debe ser igual a la fila final
  v_rec := to_jsonb(jsonb_populate_record(NULL::public.quotes, v_snap));
  FOREACH v_key IN ARRAY v_fields LOOP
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

CREATE OR REPLACE FUNCTION public.quote_public_doc(p_snapshot jsonb, p_created_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT jsonb_build_object(
      'folio', p_snapshot -> 'folio',
      'created_at', to_char((timezone('America/Mexico_City', p_created_at))::date, 'YYYY-MM-DD'),
      'company', jsonb_build_object(
          'company_name', p_snapshot -> 'company_snapshot' -> 'company_name', 'phone', p_snapshot -> 'company_snapshot' -> 'phone',
          'email', p_snapshot -> 'company_snapshot' -> 'email', 'address', p_snapshot -> 'company_snapshot' -> 'address',
          'website', p_snapshot -> 'company_snapshot' -> 'website',
          'terms', CASE WHEN (p_snapshot ->> 'snapshot_version') = '3' THEN public.quote_tr(p_snapshot -> 'company_snapshot' -> 'terms', p_snapshot -> 'doc_lang_data' -> 'terms')
                        ELSE p_snapshot -> 'company_snapshot' -> 'terms' END),
      'client', jsonb_build_object('name', p_snapshot -> 'client_name'),
      'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                             'name', CASE WHEN (p_snapshot ->> 'snapshot_version') = '3' THEN public.quote_tr(e -> 'name', (p_snapshot -> 'doc_lang_data' -> 'items') -> (o::int - 1) -> 'name') ELSE e -> 'name' END,
                             'unit', CASE WHEN (p_snapshot ->> 'snapshot_version') = '3'
                                          THEN COALESCE(to_jsonb(public.quote_unit_en(e ->> 'unit')), public.quote_tr(e -> 'unit', (p_snapshot -> 'doc_lang_data' -> 'items') -> (o::int - 1) -> 'unit'))
                                          ELSE e -> 'unit' END,
                             'qty', e -> 'qty', 'price', e -> 'price', 'subtotal', e -> 'subtotal') ORDER BY o)
                           FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_snapshot -> 'items') = 'array' THEN p_snapshot -> 'items' ELSE '[]'::jsonb END) WITH ORDINALITY AS t(e, o)), '[]'::jsonb),
      'discount_type', p_snapshot -> 'discount_type', 'discount_value', p_snapshot -> 'discount_value', 'discount', p_snapshot -> 'discount',
      'subtotal', p_snapshot -> 'subtotal', 'iva_rate', p_snapshot -> 'iva_rate', 'apply_iva', p_snapshot -> 'apply_iva', 'iva', p_snapshot -> 'iva', 'total', p_snapshot -> 'total',
      'install_time_value', p_snapshot -> 'install_time_value', 'install_time_unit', p_snapshot -> 'install_time_unit',
      'notes', CASE WHEN (p_snapshot ->> 'snapshot_version') = '3' THEN public.quote_tr(p_snapshot -> 'notes', p_snapshot -> 'doc_lang_data' -> 'notes') ELSE p_snapshot -> 'notes' END,
      'quote_type', p_snapshot -> 'quote_type', 'requires_service', p_snapshot -> 'requires_service')
    || CASE WHEN (p_snapshot -> 'requires_service') = 'true'::jsonb
            THEN jsonb_build_object('service_address', CASE WHEN (p_snapshot ->> 'snapshot_version') = '3' THEN public.quote_tr(p_snapshot -> 'service_address', p_snapshot -> 'doc_lang_data' -> 'service_address') ELSE p_snapshot -> 'service_address' END)
            ELSE '{}'::jsonb END
    || CASE WHEN (p_snapshot ->> 'snapshot_version') IN ('2', '3') THEN jsonb_build_object('currency', p_snapshot -> 'currency', 'fx_usd_mxn', p_snapshot -> 'fx_usd_mxn') ELSE '{}'::jsonb END
    || CASE WHEN (p_snapshot ->> 'snapshot_version') = '3' THEN jsonb_build_object('doc_lang', p_snapshot -> 'doc_lang') ELSE '{}'::jsonb END
    || CASE WHEN jsonb_typeof(p_snapshot -> 'renewal') = 'object'                              -- [RENOVACION] solo las fechas visibles; el tipo es interno
            THEN jsonb_build_object('renewal', jsonb_strip_nulls(jsonb_build_object('updated_on', p_snapshot -> 'renewal' -> 'updated_on', 'valid_until', p_snapshot -> 'renewal' -> 'valid_until', 'renewed_on', p_snapshot -> 'renewal' -> 'renewed_on')))
            ELSE '{}'::jsonb END
$fn$;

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
  v_fields text[];                       -- [N3C3]
BEGIN
  SELECT * INTO q FROM public.quotes WHERE id = p_quote_id;
  IF NOT FOUND THEN RETURN 'quote_missing'; END IF;
  IF q.content_revision IS NULL THEN RETURN 'no_revision'; END IF;
  IF q.company_snapshot IS NULL THEN RETURN 'not_modern'; END IF;
  IF q.valid_until IS NULL THEN RETURN 'no_valid_until'; END IF;
  v_path := 'quotes/' || q.id::text || '/revisions/' || q.content_revision::text || '.pdf';
  IF q.pdf_storage_path IS DISTINCT FROM v_path THEN RETURN 'path'; END IF;

  v_snap := q.published_snapshot;
  IF v_snap IS NULL OR jsonb_typeof(v_snap) <> 'object' THEN RETURN 'snapshot_shape'; END IF;
  v_fields := public.quote_snapshot_fields_for(v_snap ->> 'snapshot_version');        -- [N3C3]
  IF v_fields IS NULL THEN RETURN 'snapshot_shape'; END IF;
  IF v_snap ? 'renewal' THEN v_fields := v_fields || ARRAY['renewal']::text[];            -- [RENOVACION]
  ELSIF q.renewal IS NOT NULL THEN RETURN 'snapshot_mismatch:renewal'; END IF;
  IF v_snap ->> 'snapshot_version' = '3' THEN                                          -- [IDIOMA]
    IF q.doc_lang IS DISTINCT FROM 'en' THEN RETURN 'snapshot_mismatch:doc_lang'; END IF;
  ELSE
    IF q.currency IS DISTINCT FROM (CASE v_snap ->> 'snapshot_version' WHEN '2' THEN 'USD' ELSE 'MXN' END) THEN RETURN 'snapshot_mismatch:currency'; END IF;
    IF q.doc_lang IS DISTINCT FROM 'es' OR q.doc_lang_data IS NOT NULL THEN RETURN 'snapshot_mismatch:doc_lang'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_snap) k WHERE k <> ALL (v_fields || ARRAY['snapshot_version'])) THEN RETURN 'snapshot_shape'; END IF;
  FOREACH v_key IN ARRAY v_fields LOOP
    IF NOT (v_snap ? v_key) THEN RETURN 'snapshot_shape'; END IF;
  END LOOP;

  BEGIN
    v_rec := to_jsonb(jsonb_populate_record(NULL::public.quotes, v_snap));
  EXCEPTION WHEN OTHERS THEN
    RETURN 'snapshot_shape';
  END;
  v_row := to_jsonb(q);
  FOREACH v_key IN ARRAY v_fields LOOP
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

-- E. Disparador: la renovación se valida en el servidor
CREATE OR REPLACE FUNCTION public.quote_renewal_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_r jsonb := NEW.renewal;
  v_hoy text := to_char(public.quote_today_mx(), 'YYYY-MM-DD');
BEGIN
  -- Solo al PUBLICAR una revisión marcada como renovada. El resto de los cambios no pasa por aquí.
  IF NEW.content_revision IS NULL OR NEW.content_revision IS NOT DISTINCT FROM OLD.content_revision THEN
    RETURN NULL;
  END IF;
  -- El antecedente de una renovación no se pierde al publicar otra versión.
  IF v_r IS NULL THEN
    IF OLD.renewal IS NOT NULL THEN
      RAISE EXCEPTION 'El antecedente de la renovación no se puede quitar' USING ERRCODE = 'PB042';
    END IF;
    RETURN NULL;
  END IF;
  IF OLD.content_revision IS NULL THEN
    RAISE EXCEPTION 'La primera publicación no es una renovación' USING ERRCODE = 'PB042';
  END IF;
  -- Misma marca que antes (no se anuncia nada nuevo): solo vale si la vigencia tampoco cambió.
  IF v_r IS NOT DISTINCT FROM OLD.renewal THEN
    IF NEW.valid_until IS DISTINCT FROM OLD.valid_until THEN
      RAISE EXCEPTION 'La vigencia cambió sin una marca nueva' USING ERRCODE = 'PB042';
    END IF;
    RETURN NULL;
  END IF;
  IF jsonb_typeof(v_r) IS DISTINCT FROM 'object' OR NOT coalesce(v_r ->> 'kind' IN ('validity', 'content', 'update'), false)
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_r) k
                 WHERE k NOT IN ('kind', 'updated_on', 'valid_until', 'previous_valid_until') AND NOT (k = 'renewed_on' AND v_r ->> 'kind' = 'update')) THEN
    RAISE EXCEPTION 'La marca de renovación no tiene la forma esperada' USING ERRCODE = 'PB042';
  END IF;
  -- La fecha de actualización la decide el reloj de la base (Ciudad de México), no el del navegador.
  IF (v_r ->> 'updated_on') IS DISTINCT FROM v_hoy THEN
    RAISE EXCEPTION 'La fecha de actualización (%) no es la de hoy (%). Vuelve a guardar.', v_r ->> 'updated_on', v_hoy USING ERRCODE = 'PB042';
  END IF;
  IF (v_r ->> 'valid_until') IS DISTINCT FROM to_char(NEW.valid_until, 'YYYY-MM-DD') THEN
    RAISE EXCEPTION 'La fecha de vencimiento de la marca no es la de la cotización' USING ERRCODE = 'PB042';
  END IF;
  IF v_r ->> 'kind' = 'update' THEN
    -- «Cotización actualizada»: exige una renovación anterior, no amplía la vigencia y repite su antecedente.
    IF OLD.renewal IS NULL OR NEW.valid_until > OLD.valid_until
       OR (v_r ->> 'previous_valid_until') IS DISTINCT FROM (OLD.renewal ->> 'previous_valid_until')
       OR (v_r ->> 'renewed_on') IS DISTINCT FROM coalesce(OLD.renewal ->> 'renewed_on', OLD.renewal ->> 'updated_on') THEN
      RAISE EXCEPTION 'La actualización no coincide con la renovación anterior' USING ERRCODE = 'PB042';
    END IF;
  ELSIF NOT coalesce(NEW.valid_until > OLD.valid_until, OLD.valid_until IS NULL)
     OR (v_r ->> 'previous_valid_until') IS DISTINCT FROM to_char(OLD.valid_until, 'YYYY-MM-DD') THEN
    RAISE EXCEPTION 'Una renovación debe ampliar la vigencia publicada' USING ERRCODE = 'PB042';
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION public.quote_renewal_gate() IS 'doneware:n3e-renovacion:v1 · valida la marca de una revisión renovada';
REVOKE ALL ON FUNCTION public.quote_renewal_gate() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS trg_quote_renewal_gate ON public.quotes;
CREATE TRIGGER trg_quote_renewal_gate AFTER UPDATE ON public.quotes FOR EACH ROW EXECUTE FUNCTION public.quote_renewal_gate();

-- F. POSTCONDICIONES
DO $post$
DECLARE v record; v_n int;
BEGIN
  FOR v IN SELECT * FROM (VALUES
      ('public.quote_protected_columns()', 'b6b4d8bc617b216ff42b3ae20a7b4d0f'),
      ('public.quote_publication_guard()', '9e2e673edcdd4ecaefaaa8adaf345a73'),
      ('public.quote_public_doc(jsonb,timestamptz)', '272d01c4b8b2becf6eff555cae900aaf'),
      ('public.quote_publication_divergence(uuid)', 'bbc151a6c62b4819f7b0e96106ff07f1')
  ) AS t(sig, despues) LOOP
    IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure(v.sig)) IS DISTINCT FROM v.despues THEN
      RAISE EXCEPTION 'POST: el cuerpo de % no es el esperado', v.sig;
    END IF;
  END LOOP;
  SELECT count(*) INTO v_n FROM n3e_antes a JOIN public.quotes q ON q.id = a.id
   WHERE a.motivo IS DISTINCT FROM public.quote_publication_divergence(q.id)
      OR a.doc IS DISTINCT FROM md5(public.quote_public_doc(q.published_snapshot, q.created_at)::text);
  IF v_n > 0 THEN RAISE EXCEPTION 'POST: % publicaciones existentes cambiaron de resultado', v_n; END IF;
  IF NOT has_function_privilege('authenticated', 'public.quote_today_mx()', 'EXECUTE') OR has_function_privilege('anon', 'public.quote_today_mx()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.quote_renewal_gate()', 'EXECUTE') THEN
    RAISE EXCEPTION 'POST: privilegios inesperados';
  END IF;
END
$post$;

COMMIT;
