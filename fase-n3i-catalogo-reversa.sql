-- =============================================================================
-- N3-I — CATÁLOGO Y PRECIOS: REVERSA PROPUESTA de fase-n3i-catalogo-migracion.sql
-- =============================================================================
-- ESTADO: ARCHIVO PARA REVISIÓN. Probada solo en el Postgres local de laboratorio. No ejecutada en ninguna base remota.
-- ORDEN: primero volver a la aplicación anterior; después este archivo.
--
-- ADVERTENCIA DE DATOS: DROP COLUMN destruye las descripciones y las referencias de imagen del CATÁLOGO. Antes de ejecutar, respalda:
--     COPY (SELECT id, name, description, image_path FROM public.catalog_items WHERE description IS NOT NULL OR image_path IS NOT NULL) TO STDOUT WITH CSV HEADER;
--
-- NO se borra el bucket catalog_images ni sus archivos: las cotizaciones guardadas conservan la ruta de la imagen dentro de sus conceptos (quotes.items y
-- la versión publicada) y los PDF ya publicados no dependen de ellos. Se conserva la política de lectura y solo se retira la de subida. Vaciar o eliminar el
-- bucket, si algún día se decide, es un paso aparte y manual (perdería las imágenes de borradores y cotizaciones sin PDF guardado).
-- name y el resto de las columnas NO se tocan.
-- =============================================================================

BEGIN;
DROP POLICY IF EXISTS catalog_images_insert_authenticated ON storage.objects;
ALTER TABLE public.catalog_items DROP CONSTRAINT IF EXISTS catalog_image_path_check;
ALTER TABLE public.catalog_items DROP COLUMN IF EXISTS image_path;
ALTER TABLE public.catalog_items DROP CONSTRAINT IF EXISTS catalog_description_len_check;
ALTER TABLE public.catalog_items DROP COLUMN IF EXISTS description;
COMMIT;
