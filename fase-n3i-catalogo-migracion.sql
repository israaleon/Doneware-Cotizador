-- =============================================================================
-- N3-I — CATÁLOGO Y PRECIOS: descripción e imagen opcionales. MIGRACIÓN PROPUESTA (base de datos + Storage).
-- =============================================================================
-- ESTADO: ARCHIVO PARA REVISIÓN. Probada SOLO en el Postgres local de laboratorio (Storage simulado). No ejecutada en ninguna base remota;
-- aplicarla en producción requiere orden expresa y va ANTES de publicar la aplicación de esta ronda.
--
-- ORDEN: 1) este archivo (una sola transacción: A y B se aplican juntas o no se aplica nada) · 2) fase-n3i-catalogo-verificacion.sql · 3) publicar la aplicación.
--
-- A. BASE DE DATOS (public.catalog_items)
--    · description text, opcional, máximo 750 caracteres (catalog_description_len_check).
--    · image_path  text, opcional: ruta privada <usuario>/<id>.<jpg|png> dentro del bucket (catalog_image_path_check).
--    catalog_items.name sigue siendo el TÍTULO (no se renombra ni se recorta). Sin valor por defecto ni relleno de filas existentes.
--    Las descripciones que ya existan se conservan: al cambiar el máximo solo se reemplaza la restricción (500 -> 750 si ya estaba la anterior).
--    No se tocan políticas, permisos, triggers, índices, favoritos ni datos de cotizaciones (los conceptos de quotes.items son jsonb).
--
-- B. STORAGE
--    · Bucket PRIVADO catalog_images, máximo 2 MB por archivo, solo image/jpeg e image/png.
--    · Políticas en storage.objects, acotadas a ese bucket: SELECT (usuarios con sesión; el catálogo es compartido) e INSERT (cada usuario en su carpeta).
--    · SIN políticas de UPDATE ni DELETE: desde la aplicación los archivos son inmutables. Así, reemplazar o quitar una imagen en el catálogo no cambia
--      borradores, cotizaciones publicadas ni sus PDF. Los archivos que dejan de usarse permanecen (no hay limpieza automática).
--
-- La descripción y la ruta de la imagen son INTERNAS: la ruta pública no las entrega y el recibo no muestra imágenes.
-- Idempotente: se puede ejecutar de nuevo sin efecto.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.catalog_items') IS NULL THEN
    RAISE EXCEPTION 'PRECONDICION: falta public.catalog_items';
  END IF;
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION 'PRECONDICION: falta el esquema storage';
  END IF;
  -- La app ofrece además las unidades «metro» y «kilogramo»: no puede haber una restricción sobre unit que las rechace.
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.catalog_items'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~* '\munit\M') THEN
    RAISE EXCEPTION 'PRECONDICION: catalog_items tiene una restricción sobre unit; revisarla antes de continuar';
  END IF;
END $$;

-- ---------- A. Columnas y restricciones ----------
ALTER TABLE public.catalog_items ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE public.catalog_items ADD COLUMN IF NOT EXISTS image_path text;

ALTER TABLE public.catalog_items DROP CONSTRAINT IF EXISTS catalog_description_len_check;
ALTER TABLE public.catalog_items
  ADD CONSTRAINT catalog_description_len_check
  CHECK (description IS NULL OR char_length(description) <= 750);

ALTER TABLE public.catalog_items DROP CONSTRAINT IF EXISTS catalog_image_path_check;
ALTER TABLE public.catalog_items
  ADD CONSTRAINT catalog_image_path_check
  CHECK (image_path IS NULL OR image_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$');

COMMENT ON COLUMN public.catalog_items.description IS
  'N3-I: descripción opcional del producto o servicio (máximo 750 caracteres). Interna: ayuda a elegirlo y se copia como texto de solo lectura al concepto de la cotización; no se imprime en documentos. name es el título.';
COMMENT ON COLUMN public.catalog_items.image_path IS
  'N3-I: ruta privada de la imagen opcional en el bucket catalog_images. Se copia al concepto de la cotización; los archivos no se sobrescriben ni se borran.';

-- ---------- B. Storage ----------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('catalog_images', 'catalog_images', false, 2097152, ARRAY['image/jpeg', 'image/png'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 2097152, allowed_mime_types = ARRAY['image/jpeg', 'image/png'];

DROP POLICY IF EXISTS catalog_images_select_authenticated ON storage.objects;
CREATE POLICY catalog_images_select_authenticated ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'catalog_images');

DROP POLICY IF EXISTS catalog_images_insert_authenticated ON storage.objects;
CREATE POLICY catalog_images_insert_authenticated ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'catalog_images' AND (storage.foldername(name))[1] = auth.uid()::text);

COMMIT;
