-- =============================================================================
-- N3-I — CATÁLOGO Y PRECIOS: VERIFICACIÓN de fase-n3i-catalogo-migracion.sql (solo lectura salvo las pruebas de las restricciones, que se revierten)
-- Cada consulta debe devolver ok = true; el último bloque falla con un error si las restricciones no se comportan como deben.
-- =============================================================================
SELECT 'columnas description e image_path (text, nullable, sin valor por defecto)' AS prueba,
       (SELECT count(*) FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'catalog_items' AND column_name IN ('description', 'image_path')
          AND data_type = 'text' AND is_nullable = 'YES' AND column_default IS NULL) = 2 AS ok;

SELECT 'restricción de la descripción (máx. 750)' AS prueba,
       EXISTS (SELECT 1 FROM pg_constraint
               WHERE conrelid = 'public.catalog_items'::regclass AND conname = 'catalog_description_len_check'
                 AND pg_get_constraintdef(oid) ILIKE '%750%') AS ok;

SELECT 'restricción de la ruta de imagen' AS prueba,
       EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.catalog_items'::regclass AND conname = 'catalog_image_path_check') AS ok;

SELECT 'bucket catalog_images privado, 2 MB, solo JPEG y PNG' AS prueba,
       EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'catalog_images' AND public = false AND file_size_limit = 2097152
                 AND allowed_mime_types @> ARRAY['image/jpeg', 'image/png'] AND cardinality(allowed_mime_types) = 2) AS ok;

SELECT 'políticas propias del bucket: solo SELECT e INSERT, para authenticated' AS prueba,
       (SELECT string_agg(cmd || ':' || array_to_string(roles, ','), ' ' ORDER BY cmd) FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'catalog_images_%') = 'INSERT:authenticated SELECT:authenticated' AS ok;

-- Ninguna otra política puede permitir cambiar o borrar estos archivos: ni una sobre este bucket ni una sin filtro de bucket.
SELECT 'ninguna política permite actualizar ni borrar en catalog_images' AS prueba,
       NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND permissive = 'PERMISSIVE' AND cmd IN ('UPDATE', 'DELETE', 'ALL')
                     AND (coalesce(qual, '') || coalesce(with_check, '') !~ 'bucket_id' OR coalesce(qual, '') || coalesce(with_check, '') ~ 'catalog_images')) AS ok;

-- Lo que ya existía sigue igual: llave primaria, SKU único, tipo producto/servicio y la política de acceso de la tabla.
SELECT 'restricciones e índices anteriores intactos' AS prueba,
       (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.catalog_items'::regclass AND conname IN ('catalog_items_pkey', 'catalog_sku_unique', 'catalog_type_check')) = 3 AS ok;

SELECT 'política de acceso de catalog_items intacta' AS prueba,
       EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'catalog_items') AS ok;

-- Pruebas de las restricciones (se revierten): 750 se aceptan, 751 se rechazan; una ruta de imagen bien formada se acepta y otra cualquiera no.
BEGIN;
DO $$
DECLARE ok750 boolean := false; rechazo751 boolean := false; ok_ruta boolean := false; rechazo_ruta boolean := false;
BEGIN
  INSERT INTO public.catalog_items (name, description) VALUES ('__verificacion_750__', repeat('x', 750));
  ok750 := true;
  BEGIN
    INSERT INTO public.catalog_items (name, description) VALUES ('__verificacion_751__', repeat('x', 751));
  EXCEPTION WHEN check_violation THEN rechazo751 := true;
  END;
  INSERT INTO public.catalog_items (name, image_path) VALUES ('__verificacion_ruta__', '00000000-0000-0000-0000-000000000000/11111111-1111-1111-1111-111111111111.png');
  ok_ruta := true;
  BEGIN
    INSERT INTO public.catalog_items (name, image_path) VALUES ('__verificacion_ruta_mala__', '../otra/cosa.gif');
  EXCEPTION WHEN check_violation THEN rechazo_ruta := true;
  END;
  IF NOT (ok750 AND rechazo751 AND ok_ruta AND rechazo_ruta) THEN
    RAISE EXCEPTION 'VERIFICACION FALLIDA: 750=% · 751 rechazado=% · ruta=% · ruta mala rechazada=%', ok750, rechazo751, ok_ruta, rechazo_ruta;
  END IF;
  RAISE NOTICE 'restricciones OK: 750 aceptados · 751 rechazados · ruta de imagen validada';
END $$;
ROLLBACK;
