-- fase-n3g-eliminacion-cierre.sql — PASO 2 de 2: la app ya no puede borrar físicamente cotizaciones ni recibos.
-- Aplicar DESPUÉS de publicar la app que usa quote_delete(). Con la app anterior, «Eliminar» dejaría de borrar (0 filas, sin daño).
-- service_role y las funciones SECURITY DEFINER no pasan por esta política.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE POLICY quotes_no_direct_delete ON public.quotes AS RESTRICTIVE FOR DELETE TO public USING (false);
COMMIT;
