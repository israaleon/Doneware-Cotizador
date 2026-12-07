-- =============================================================================
-- N3-C.2 — BORRADORES: REVERSA PROPUESTA de fase-n3c2-borradores-migracion.sql
-- =============================================================================
-- ESTADO: ARCHIVO PARA REVISIÓN. No ejecutado en ninguna base remota (sí se probó en el Postgres local de
-- laboratorio: tras la reversa no queda ningún objeto quote_draft*).
--
-- QUÉ HACE: elimina el trigger trg_quote_reserved_id_guard de quotes y su función, las 7 funciones quote_draft_* y la tabla quote_drafts. NO toca filas, columnas, políticas, permisos ni otros
-- triggers de quotes, clients ni nada existente (la migración solo creó objetos nuevos).
--
-- ADVERTENCIA DE DATOS: DROP TABLE destruye TODOS los borradores guardados (no hay copia). Antes de ejecutar en
-- un entorno con borradores que importen, respalda:
--     COPY (SELECT * FROM public.quote_drafts) TO STDOUT WITH CSV HEADER;   -- o pg_dump -t public.quote_drafts
-- Las cotizaciones publicadas NO dependen de los borradores (ninguna FK entrante apunta a quote_drafts), así que la
-- reversa no afecta cotizaciones, PDF, enlaces ni recibos. La aplicación (si ya tiene el código de borradores
-- desplegado) mostrará el error de «no se pudo cargar» en Borradores y bloqueará «Guardar borrador y salir»;
-- por eso la reversa SQL debe acompañarse de la reversa del código (no desplegar sin tabla).
-- =============================================================================

BEGIN;

-- PRIMERO el trigger y su función (viven en quotes; leen quote_drafts): se eliminan antes que la tabla. No se toca ningún otro trigger, política ni dato de quotes.
DROP TRIGGER IF EXISTS trg_quote_reserved_id_guard ON public.quotes;
DROP FUNCTION IF EXISTS public.quote_reserved_id_guard();

DROP FUNCTION IF EXISTS public.quote_draft_delete_all();
DROP FUNCTION IF EXISTS public.quote_draft_delete(uuid, integer);
DROP FUNCTION IF EXISTS public.quote_draft_mark_published(uuid, uuid);
DROP FUNCTION IF EXISTS public.quote_draft_reserve_quote(uuid, uuid);
DROP FUNCTION IF EXISTS public.quote_draft_get(uuid);
DROP FUNCTION IF EXISTS public.quote_draft_list(integer, integer);
DROP FUNCTION IF EXISTS public.quote_draft_save(uuid, integer, uuid, jsonb, text, text, uuid, uuid);

DROP TABLE IF EXISTS public.quote_drafts; -- elimina también sus índices, restricciones y la política quote_drafts_owner

COMMIT;
