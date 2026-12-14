-- =============================================================================
-- N3-C.3 — IDIOMA DEL DOCUMENTO (ESPAÑOL / INGLÉS) · MIGRACIÓN
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Se aplica DESPUÉS de fase-n3c3-moneda-migracion.sql y fase-n3c3-recibo-migracion.sql. Generado por N3-C3-local/bloque345/sql/generar_sql_idioma.mjs.
-- =============================================================================
-- Qué hace (una sola transacción; si una comprobación falla no cambia nada):
--   1) quotes.doc_lang ('es' por defecto) y quotes.doc_lang_data (versión en inglés usada, sus plantillas congeladas y su procedencia; solo en inglés), con su regla de coherencia.
--      Todas las filas existentes quedan en español sin reescribir importes, snapshots ni hashes.
--   2) (retirado 2026-12-10) Ya no se capturan textos en inglés en Ajustes ni en el Catálogo: no se crean app_config.doc_en ni catalog_items.name_en.
--   3) snapshot versión 3 = documento en inglés (moneda MXN o USD). Las versiones 1 y 2 siguen siendo siempre español.
--   4) (2026-12-11) la traducción automática quedó DIFERIDA: la base NO admite revisiones nuevas en inglés (PB030). Las versiones 1 y 2 (español, MXN/USD) son las únicas que se publican; la estructura de idioma y las revisiones históricas se conservan.
--   5) documento público: el inglés sale ya resuelto; consentimiento 2 (inglés) con su texto exacto copiado en el evento (consent_lang, consent_text).
--   6) el recibo hereda idioma y traducciones de su cotización y quedan protegidos con el resto de datos congelados.
--   7) (retirado 2026-12-11) ya no hay interruptor ni disparador de contingencia de inglés: la regla del punto 4 es permanente hasta que se decida otra cosa.
-- No toca: ensure/revocar/regenerar token, contract_quote, cancel_quote_contract, Storage, políticas, servicios, auditorías ni borradores.
-- Orden: aplicar y verificar ANTES de desplegar el código. La aplicación anterior sigue funcionando (todo en español).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A. PRECONDICIONES
DO $pre$
DECLARE
  v record;
  v_oid oid;
  v_md5 text;
  v_n int;
BEGIN
  IF current_setting('server_version_num')::int < 150000 THEN RAISE EXCEPTION 'PRECONDICION: se requiere PostgreSQL >= 15'; END IF;
  -- cada función a reemplazar es la vigente conocida (Moneda + recibo + P-TOKEN), o ya es la de esta migración (reejecución)
  FOR v IN SELECT * FROM (VALUES
      ('public.quote_snapshot_fields_for(text)','4472dd763274301457f386c638fb09bd','0cf4f64af1092ad004b77ce47c687785'),
      ('public.quote_protected_columns()','86d319d46906e9849dbc0a351a900718','a0f45692970aa3cf49b8a557dc7715f3'),
      ('public.quote_publication_guard()','b1484004afdcc35677eb5632cf59b5b6','061a9386cbe1d3a7d818b44dca166b65'),
      ('public.quote_public_doc(jsonb,timestamptz)','964ae74526848a218669b0a16f6f832b','9beac4f5263d319d99032e94ae84b2b5'),
      ('public.quote_publication_divergence(uuid)','0cb1f2e23d7c0007f4a2e681822e598f','8366de7f8da4bd48ca744dd8ce5882a6'),
      ('public._contract_quote_core(uuid,text,uuid,text)','6c7d34ee51a088ab605c94aa95898d9d','96b2aa63299c37d5b4709fb05de560b8'),
      ('public.quote_receipt_guard()','ffd09517fc423764b4b6825d0f1d8628','47c3fe13862a048a20dade6a66ee74eb'),
      ('public.get_public_quote_by_token(text)','d5ab135454b4f13a6d33fcd89c0aac84','ea4d9564a4a445a1584ce66c3a54384d'),
      ('public.accept_quote_by_token(text,uuid,text,boolean,smallint)','cab54c27f4b79ee1453a753c87d1b68f','5b997e9b50396aba904dd276d1281ecd')
  ) AS t(sig, antes, despues) LOOP
    v_oid := to_regprocedure(v.sig);
    IF v_oid IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta %', v.sig; END IF;
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
    IF v_md5 <> v.antes AND NOT (v_md5 = v.despues AND coalesce(obj_description(v_oid, 'pg_proc'), '') LIKE 'doneware:n3c3-idioma:v1%') THEN
      RAISE EXCEPTION 'PRECONDICION: % no es la versión esperada (md5 %). Revisar antes de continuar', v.sig, v_md5;
    END IF;
  END LOOP;
  IF to_regclass('public.app_config') IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta public.app_config'; END IF;
  IF to_regclass('public.catalog_items') IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta public.catalog_items'; END IF;
  IF to_regclass('public.quote_acceptance_events') IS NULL THEN RAISE EXCEPTION 'PRECONDICION: falta public.quote_acceptance_events'; END IF;
  FOR v IN SELECT * FROM (VALUES ('public.quote_unit_en(text)'), ('public.quote_tr(jsonb,jsonb)'), ('public.quote_consent_text(smallint)')) AS t(sig) LOOP
    v_oid := to_regprocedure(v.sig);
    IF v_oid IS NOT NULL AND coalesce(obj_description(v_oid, 'pg_proc'), '') NOT LIKE 'doneware:n3c3-idioma:v1%' THEN
      RAISE EXCEPTION 'PRECONDICION: ya existe % y no pertenece a esta migración', v.sig;
    END IF;
  END LOOP;
  SELECT count(*) INTO v_n FROM pg_attribute a
   WHERE NOT a.attisdropped AND coalesce(col_description(a.attrelid, a.attnum), '') NOT LIKE 'doneware:n3c3-idioma:v1%'
     AND ((a.attrelid = 'public.quotes'::regclass AND a.attname IN ('doc_lang', 'doc_lang_data'))
       OR (a.attrelid = 'public.quote_acceptance_events'::regclass AND a.attname IN ('consent_lang', 'consent_text')));
  IF v_n > 0 THEN RAISE EXCEPTION 'PRECONDICION: ya existen columnas de idioma ajenas a esta migración'; END IF;
END
$pre$;

-- Foto de las publicaciones vigentes ANTES de tocar nada: al final deben dar el mismo resultado.
LOCK TABLE public.quotes IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMPORARY TABLE n3c3_idioma_antes ON COMMIT DROP AS
  SELECT q.id, public.quote_publication_divergence(q.id) AS motivo, md5(public.quote_public_doc(q.published_snapshot, q.created_at)::text) AS doc
    FROM public.quotes q WHERE q.content_revision IS NOT NULL;

-- B. COLUMNAS (por defecto todo queda en español / NULL: ninguna fila cambia de contenido)
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS doc_lang      text NOT NULL DEFAULT 'es',
  ADD COLUMN IF NOT EXISTS doc_lang_data jsonb;
COMMENT ON COLUMN public.quotes.doc_lang      IS 'doneware:n3c3-idioma:v1 · idioma del documento (es | en); independiente de la moneda';
COMMENT ON COLUMN public.quotes.doc_lang_data IS 'doneware:n3c3-idioma:v1 · versión en inglés (solo en inglés): { dict_version, items:[{name,unit}], notes, terms, bank_info, service_address, templates, templates_source, provenance }';
ALTER TABLE public.quote_acceptance_events
  ADD COLUMN IF NOT EXISTS consent_lang text,
  ADD COLUMN IF NOT EXISTS consent_text text;
COMMENT ON COLUMN public.quote_acceptance_events.consent_lang IS 'doneware:n3c3-idioma:v1 · idioma del consentimiento aceptado (NULL = evento anterior, español versión 1)';
COMMENT ON COLUMN public.quote_acceptance_events.consent_text IS 'doneware:n3c3-idioma:v1 · texto exacto del consentimiento aceptado (NULL = evento anterior)';
DO $ck$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.quotes'::regclass AND conname = 'quotes_doc_lang_ck') THEN
    ALTER TABLE public.quotes ADD CONSTRAINT quotes_doc_lang_ck CHECK (
      (doc_lang = 'es' AND doc_lang_data IS NULL)
      OR (doc_lang = 'en' AND doc_lang_data IS NOT NULL AND jsonb_typeof(doc_lang_data) = 'object'));
  END IF;
  COMMENT ON CONSTRAINT quotes_doc_lang_ck ON public.quotes IS 'doneware:n3c3-idioma:v1 · coherencia idioma/traducciones';
END
$ck$;

-- C. FUNCIONES
-- Diccionario de unidades de la lista del Catálogo (mismo contenido que lib/docText.js; una prueba compara ambos).
CREATE OR REPLACE FUNCTION public.quote_unit_en(p_unit text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE lower(btrim(p_unit)) WHEN 'pieza' THEN 'piece' WHEN 'servicio' THEN 'service' WHEN 'mes' THEN 'month' WHEN 'hora' THEN 'hour' END
$$;
COMMENT ON FUNCTION public.quote_unit_en(text) IS 'doneware:n3c3-idioma:v1 · unidad de la lista del Catálogo en inglés (NULL si la unidad no está en la lista)';

-- Texto en inglés de un contenido capturado: su traducción, o el original si se marcó «sirve igual».
CREATE OR REPLACE FUNCTION public.quote_tr(p_orig jsonb, p_tr jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p_tr) = 'string' AND btrim(p_tr #>> '{}') <> '' THEN p_tr ELSE p_orig END
$$;
COMMENT ON FUNCTION public.quote_tr(jsonb, jsonb) IS 'doneware:n3c3-idioma:v1 · contenido en inglés (traducción escrita o el original marcado «sirve igual»)';


-- Texto EXACTO del consentimiento por versión (queda copiado en cada evento de aceptación).
CREATE OR REPLACE FUNCTION public.quote_consent_text(p_version smallint) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE p_version
    WHEN 1 THEN 'He revisado esta versión de la cotización y acepto sus conceptos, importes y condiciones.'
    WHEN 2 THEN 'I have reviewed this version of the quote and I accept its items, amounts and terms.' END
$$;
COMMENT ON FUNCTION public.quote_consent_text(smallint) IS 'doneware:n3c3-idioma:v1 · texto exacto del consentimiento (1 = español, 2 = inglés)';
DO $acl$
DECLARE r record; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.quote_unit_en(text)', 'public.quote_tr(jsonb,jsonb)', 'public.quote_consent_text(smallint)'] LOOP
    FOR r IN SELECT DISTINCT a.grantee FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = to_regprocedure(f) AND a.grantee <> p.proowner AND a.grantee <> 0 LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, pg_get_userbyid(r.grantee));
    END LOOP;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END
$acl$;

CREATE OR REPLACE FUNCTION public.quote_snapshot_fields_for(p_version text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE p_version
    WHEN '1' THEN public.quote_snapshot_fields()
    WHEN '2' THEN public.quote_snapshot_fields() || ARRAY['currency','fx_usd_mxn','discount_fx']::text[]
    WHEN '3' THEN public.quote_snapshot_fields() || ARRAY['currency','fx_usd_mxn','discount_fx','doc_lang','doc_lang_data']::text[]   -- [IDIOMA] inglés, en MXN o USD
  END
$$;
COMMENT ON FUNCTION public.quote_snapshot_fields_for(text) IS 'doneware:n3c3-idioma:v1 · claves de published_snapshot por versión (1 español MXN, 2 español USD, 3 inglés)';

CREATE OR REPLACE FUNCTION public.quote_protected_columns() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT ARRAY['folio','created_at','client_id','client_name','client_phone','client_email','client_address','client_snapshot',
    'company_snapshot','items','discount_type','discount_value','discount','subtotal','iva','iva_rate','apply_iva','total',
    'valid_days','install_time_value','install_time_unit','notes','quote_type','requires_service','service_address',
    'published_snapshot','pdf_storage_path','currency','fx_usd_mxn','discount_fx','doc_lang','doc_lang_data']::text[]
$$;
COMMENT ON FUNCTION public.quote_protected_columns() IS 'doneware:n3c3-idioma:v1 · campos protegidos del contenido publicado (con idioma)';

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
COMMENT ON FUNCTION public.quote_publication_guard() IS 'doneware:n3c3-idioma:v1 · trigger de integridad de publicación con moneda e idioma';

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
$fn$;
COMMENT ON FUNCTION public.quote_public_doc(jsonb,timestamptz) IS 'doneware:n3c3-idioma:v1 · documento público (lista blanca) con moneda e idioma; el inglés sale ya resuelto';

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
COMMENT ON FUNCTION public.quote_publication_divergence(uuid) IS 'doneware:n3c3-idioma:v1 · coherencia de la publicación vigente con moneda e idioma';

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
COMMENT ON FUNCTION public._contract_quote_core(uuid,text,uuid,text) IS 'doneware:n3c3-idioma:v1 · núcleo contractual INTERNO; el recibo hereda moneda e idioma. Sin EXECUTE para roles de aplicación';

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
    FOREACH k IN ARRAY ARRAY['folio', 'status', 'related_folio', 'created_at', 'client_name', 'client_phone', 'client_email', 'client_address', 'client_snapshot', 'company_snapshot', 'items', 'discount_type', 'discount_value', 'discount', 'subtotal', 'iva', 'iva_rate', 'apply_iva', 'total', 'valid_days', 'install_time_value', 'install_time_unit', 'notes', 'quote_type', 'currency', 'fx_usd_mxn', 'doc_lang', 'doc_lang_data', 'receipt_format', 'receipt_logo'] LOOP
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
COMMENT ON FUNCTION public.quote_receipt_guard() IS 'doneware:n3c3-idioma:v1 · protege datos congelados (incluido el idioma) y PDF confirmado';

CREATE OR REPLACE FUNCTION public.get_public_quote_by_token(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE
  v_q       public.quotes%ROWTYPE;
  v_ev      public.quote_acceptance_events%ROWTYPE;
  v_company text;
  v_div     text;
  v_pub     timestamptz;
  v_has_ev  boolean;
BEGIN
  IF p_token IS NULL OR length(p_token) <> 64 OR p_token !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('state', 'invalid'); END IF;
  SELECT q.* INTO v_q FROM public.quotes q JOIN public.quote_acceptance_tokens t ON t.quote_id = q.id WHERE t.token = p_token AND t.status = 'active';   -- [PT]
  IF NOT FOUND OR v_q.status <> 'cotizacion' THEN RETURN jsonb_build_object('state', 'invalid'); END IF;
  v_company := v_q.company_snapshot ->> 'company_name';

  SELECT e.* INTO v_ev FROM public.quote_acceptance_events e WHERE e.quote_id = v_q.id;
  v_has_ev := FOUND;

  IF v_q.lifecycle_status = 'cancelado' THEN
    RETURN jsonb_build_object('state', 'cancelled', 'folio', v_q.folio, 'company_name', v_company);
  END IF;
  IF v_q.lifecycle_status = 'contratado' THEN
    IF NOT v_has_ev THEN
      RETURN jsonb_build_object('state', 'contracted', 'folio', v_q.folio, 'company_name', v_company);
    END IF;
    -- accepted_by_name es el nombre DECLARADO por quien aceptó (texto libre), no una identidad verificada.
    -- El doc solo se entrega si la publicación sigue siendo coherente Y es exactamente la que quedó registrada en el evento (misma revisión y mismo hash del snapshot).
    v_div := public.quote_publication_divergence(v_q.id);
    RETURN jsonb_build_object('state', 'accepted', 'accepted_at', v_ev.accepted_at, 'accepted_by_name', v_ev.accepted_by_name,
                              'revision_code', left(v_ev.content_revision::text, 8), 'folio', v_q.folio, 'company_name', v_company)
           || CASE WHEN v_div IS NULL AND v_ev.content_revision = v_q.content_revision
                        AND v_ev.snapshot_sha256 = encode(sha256(convert_to(v_q.published_snapshot::text, 'UTF8')), 'hex')
                   THEN jsonb_build_object('doc', public.quote_public_doc(v_q.published_snapshot, v_q.created_at)) ELSE '{}'::jsonb END;
  END IF;
  IF v_q.lifecycle_status IS DISTINCT FROM 'cotizacion' THEN RETURN jsonb_build_object('state', 'invalid'); END IF;

  -- precontractual
  IF v_has_ev THEN
    RETURN jsonb_build_object('state', 'unavailable', 'folio', v_q.folio, 'company_name', v_company, 'server_only', jsonb_build_object('reason', 'event_without_contract'));
  END IF;
  IF v_q.content_revision IS NULL THEN
    RETURN jsonb_build_object('state', 'unpublished', 'folio', v_q.folio, 'company_name', v_company);
  END IF;
  -- Reloj REAL del servidor (clock_timestamp), no el inicio de la transacción: una transacción abierta de antemano no puede usarse para eludir el vencimiento.
  IF v_q.valid_until IS NOT NULL AND NOT public.quote_acceptance_is_open(v_q.valid_until, clock_timestamp()) THEN
    RETURN jsonb_build_object('state', 'expired', 'folio', v_q.folio, 'company_name', v_company, 'valid_until', v_q.valid_until);
  END IF;
  v_div := public.quote_publication_divergence(v_q.id);
  IF v_div IS NOT NULL THEN
    RETURN jsonb_build_object('state', 'unavailable', 'folio', v_q.folio, 'company_name', v_company, 'server_only', jsonb_build_object('reason', v_div));
  END IF;

  SELECT r.published_at INTO v_pub FROM public.quote_revisions r WHERE r.quote_id = v_q.id AND r.content_revision = v_q.content_revision;
  RETURN jsonb_build_object(
    'state', 'open',
    'revision', v_q.content_revision,
    'revision_code', left(v_q.content_revision::text, 8),
    'published_at', v_pub,
    'valid_until', v_q.valid_until,
    'expires_at', public.quote_acceptance_expires_at(v_q.valid_until),
    'consent_version', CASE WHEN (v_q.published_snapshot ->> 'snapshot_version') = '3' THEN 2 ELSE 1 END,   -- [IDIOMA] 2 = consentimiento en inglés
    'doc', public.quote_public_doc(v_q.published_snapshot, v_q.created_at),
    'server_only', jsonb_build_object('logo_path', NULLIF((v_q.published_snapshot -> 'company_snapshot') ->> 'logo_storage_path', '')));
END
$fn$;
COMMENT ON FUNCTION public.get_public_quote_by_token(text) IS 'doneware:n3c3-idioma:v1 · consulta pública por token; el consentimiento depende del idioma del documento';

CREATE OR REPLACE FUNCTION public.accept_quote_by_token(p_token text, p_revision uuid, p_name text, p_consent boolean, p_consent_version smallint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $fn$
DECLARE
  v_want   smallint;                              -- [IDIOMA] versión del consentimiento que corresponde al idioma del documento (1 = español, 2 = inglés)
  v_name   text;
  v_qid    uuid;
  v_q      public.quotes%ROWTYPE;
  v_t      public.quote_acceptance_tokens%ROWTYPE;
  v_ev     public.quote_acceptance_events%ROWTYPE;
  v_has_ev boolean;
  v_div    text;
  v_core   jsonb;
  v_sha    text;
  v_now    timestamptz;
BEGIN
  -- 1) forma del token (sin tocar tablas)
  IF p_token IS NULL OR length(p_token) <> 64 OR p_token !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('status', 'invalid'); END IF;

  -- 2) entradas (no dependen del estado; nombre normalizado y sin caracteres de control ni invisibles)
  IF p_revision IS NULL THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'revision'); END IF;
  IF p_consent IS DISTINCT FROM true THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'consent'); END IF;
  IF p_consent_version IS NULL OR p_consent_version NOT IN (1, 2) THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'consent_version'); END IF;
  IF p_name IS NULL OR p_name ~ '[\u0001-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]' THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'name'); END IF;
  v_name := btrim(regexp_replace(p_name, '[ \u00a0]+', ' ', 'g'));
  IF char_length(v_name) < 2 OR char_length(v_name) > 120 THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'name'); END IF;

  -- 3) orden de bloqueos Q → T → núcleo. Lectura sin bloqueo del quote_id; luego Q; luego T; se reconfirma.
  SELECT t.quote_id INTO v_qid FROM public.quote_acceptance_tokens t WHERE t.token = p_token AND t.status = 'active';   -- [PT]
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  SELECT * INTO v_q FROM public.quotes WHERE id = v_qid FOR UPDATE;               -- Q
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid'); END IF;       -- eliminada mientras esperábamos
  SELECT * INTO v_t FROM public.quote_acceptance_tokens WHERE token = p_token AND status = 'active' FOR UPDATE;   -- T  [PT] revocado mientras esperábamos => invalid
  IF NOT FOUND OR v_t.quote_id <> v_q.id THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  IF v_q.status <> 'cotizacion' THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  v_now := clock_timestamp();     -- reloj REAL, tomado con Q y T ya bloqueadas: ni una transacción antigua ni la espera por bloqueos adelantan o atrasan la decisión

  SELECT e.* INTO v_ev FROM public.quote_acceptance_events e WHERE e.quote_id = v_q.id;
  v_has_ev := FOUND;

  -- 4) estados terminales (no consumen el token ni crean nada)
  IF v_q.lifecycle_status = 'cancelado' THEN RETURN jsonb_build_object('status', 'cancelled'); END IF;
  IF v_q.lifecycle_status = 'contratado' THEN
    IF v_has_ev THEN
      -- Idempotente: informa SIEMPRE la revisión REGISTRADA en el evento (nunca la solicitada) y si la solicitada coincide con ella.
      RETURN jsonb_build_object('status', 'already_accepted', 'accepted_at', v_ev.accepted_at, 'revision_code', left(v_ev.content_revision::text, 8),
                                'requested_revision_matches', v_ev.content_revision = p_revision);
    END IF;
    RETURN jsonb_build_object('status', 'contracted');
  END IF;
  IF v_q.lifecycle_status IS DISTINCT FROM 'cotizacion' THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  IF v_has_ev THEN RETURN jsonb_build_object('status', 'unavailable', 'server_only', jsonb_build_object('reason', 'event_without_contract')); END IF;
  IF v_q.content_revision IS NULL THEN RETURN jsonb_build_object('status', 'unpublished'); END IF;
  IF v_q.valid_until IS NOT NULL AND NOT public.quote_acceptance_is_open(v_q.valid_until, v_now) THEN
    RETURN jsonb_build_object('status', 'expired', 'valid_until', v_q.valid_until);
  END IF;
  v_div := public.quote_publication_divergence(v_q.id);
  IF v_div IS NOT NULL THEN RETURN jsonb_build_object('status', 'unavailable', 'server_only', jsonb_build_object('reason', v_div)); END IF;
  IF v_q.content_revision <> p_revision THEN
    RETURN jsonb_build_object('status', 'quote_changed', 'revision', v_q.content_revision, 'revision_code', left(v_q.content_revision::text, 8));
  END IF;
  -- [IDIOMA] el consentimiento debe ser el del idioma del documento publicado: nunca se acepta un texto en español sobre un documento en inglés.
  v_want := CASE WHEN (v_q.published_snapshot ->> 'snapshot_version') = '3' THEN 2 ELSE 1 END;
  IF p_consent_version <> v_want THEN RETURN jsonb_build_object('status', 'invalid_input', 'field', 'consent_version'); END IF;

  -- 5) aceptar: núcleo (F → recibo, servicio, auditoría) → evento → token usado. Todo en esta transacción.
  v_core := public._contract_quote_core(v_q.id, v_q.pdf_storage_path, NULL, 'qr_publico');
  IF (v_core ->> 'already_contracted') IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'La aceptación de % no pudo contratar (el núcleo respondió %)', v_q.folio, v_core USING ERRCODE = 'AQ010';
  END IF;
  v_sha := encode(sha256(convert_to(v_q.published_snapshot::text, 'UTF8')), 'hex');
  INSERT INTO public.quote_acceptance_events (quote_id, token_id, folio, client_name, accepted_by_name, consent, consent_version, content_revision, pdf_storage_path, snapshot_sha256, method, accepted_at, consent_lang, consent_text)
  VALUES (v_q.id, v_t.id, v_q.folio, COALESCE(v_q.client_name, ''), v_name, true, v_want, v_q.content_revision, v_q.pdf_storage_path, v_sha, 'qr_publico', v_now,
          CASE v_want WHEN 2 THEN 'en' ELSE 'es' END, public.quote_consent_text(v_want))
  RETURNING * INTO v_ev;       -- accepted_at = reloj del servidor; ningún parámetro del llamador puede fijarlo
  UPDATE public.quote_acceptance_tokens SET used_at = v_now WHERE id = v_t.id;

  RETURN jsonb_build_object('status', 'accepted', 'accepted_at', v_ev.accepted_at, 'revision_code', left(v_ev.content_revision::text, 8),
                            'server_only', jsonb_build_object('receipt_folio', v_core ->> 'receipt_folio', 'created_service', (v_core ->> 'created_service')::boolean));
END
$fn$;
COMMENT ON FUNCTION public.accept_quote_by_token(text,uuid,text,boolean,smallint) IS 'doneware:n3c3-idioma:v1 · aceptación pública; consentimiento por idioma y texto exacto en el evento';

-- D0. regla del consentimiento (necesita quote_consent_text, creada arriba)
DO $ck2$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.quote_acceptance_events'::regclass AND conname = 'quote_acceptance_events_consent_lang_ck') THEN
    ALTER TABLE public.quote_acceptance_events ADD CONSTRAINT quote_acceptance_events_consent_lang_ck CHECK (
      (consent_lang IS NULL AND consent_text IS NULL)
      OR (consent_lang = 'es' AND consent_version = 1 AND consent_text = public.quote_consent_text(1::smallint))
      OR (consent_lang = 'en' AND consent_version = 2 AND consent_text = public.quote_consent_text(2::smallint)));
  END IF;
  COMMENT ON CONSTRAINT quote_acceptance_events_consent_lang_ck ON public.quote_acceptance_events IS 'doneware:n3c3-idioma:v1 · el texto aceptado es el de su versión e idioma';
END
$ck2$;

-- E. COMPROBACIÓN FINAL (si algo no es lo esperado se revierte toda la migración)
DO $post$
DECLARE
  v record;
  v_n int;
BEGIN
  FOR v IN SELECT * FROM (VALUES
      ('public.quote_snapshot_fields_for(text)','0cf4f64af1092ad004b77ce47c687785'),
      ('public.quote_protected_columns()','a0f45692970aa3cf49b8a557dc7715f3'),
      ('public.quote_publication_guard()','061a9386cbe1d3a7d818b44dca166b65'),
      ('public.quote_public_doc(jsonb,timestamptz)','9beac4f5263d319d99032e94ae84b2b5'),
      ('public.quote_publication_divergence(uuid)','8366de7f8da4bd48ca744dd8ce5882a6'),
      ('public._contract_quote_core(uuid,text,uuid,text)','96b2aa63299c37d5b4709fb05de560b8'),
      ('public.quote_receipt_guard()','47c3fe13862a048a20dade6a66ee74eb'),
      ('public.get_public_quote_by_token(text)','ea4d9564a4a445a1584ce66c3a54384d'),
      ('public.accept_quote_by_token(text,uuid,text,boolean,smallint)','5b997e9b50396aba904dd276d1281ecd')
  ) AS t(sig, despues) LOOP
    IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure(v.sig)) IS DISTINCT FROM v.despues THEN
      RAISE EXCEPTION 'POST: el cuerpo de % no es el esperado', v.sig;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid IN (to_regprocedure('public._contract_quote_core(uuid,text,uuid,text)'), to_regprocedure('public.quote_receipt_guard()'),
                              to_regprocedure('public.quote_unit_en(text)'), to_regprocedure('public.quote_tr(jsonb,jsonb)'), to_regprocedure('public.quote_consent_text(smallint)'))
                AND a.grantee <> p.proowner) THEN
    RAISE EXCEPTION 'POST: una función interna quedó con privilegios para otros roles';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.accept_quote_by_token(text,uuid,text,boolean,smallint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'POST: privilegios inesperados en accept_quote_by_token';
  END IF;
  SELECT count(*) INTO v_n FROM n3c3_idioma_antes a JOIN public.quotes q ON q.id = a.id
   WHERE a.motivo IS DISTINCT FROM public.quote_publication_divergence(q.id)
      OR a.doc IS DISTINCT FROM md5(public.quote_public_doc(q.published_snapshot, q.created_at)::text);
  IF v_n > 0 THEN RAISE EXCEPTION 'POST: % publicaciones existentes cambiaron de resultado', v_n; END IF;
END
$post$;

COMMIT;
