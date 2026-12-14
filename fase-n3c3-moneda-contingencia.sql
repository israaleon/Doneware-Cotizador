-- =============================================================================
-- N3-C.3 — MONEDA MXN / USD · CONTINGENCIA (operación)
-- ESTADO: ARCHIVO PARA REVISIÓN. NO aplicado en ninguna base remota. Probado solo en PostgreSQL local de laboratorio.
-- Generado por N3-C3-local/lab-sql/generar_sql.mjs a partir de los cuerpos vigentes (bloque 5, migraciones 1, 3 y 4).
-- =============================================================================
-- Detiene o reanuda las NUEVAS publicaciones en USD sin cambiar código ni revertir SQL. Lo ya publicado en USD se sigue leyendo,
-- aceptando, contratando y generando recibos. Ejecutar completo solo CONSULTA: las dos órdenes que modifican están comentadas.

-- 1) Estado (solo lectura)
SELECT usd_publishing, note, updated_at FROM public.quote_currency_switch WHERE id;
SELECT status, lifecycle_status, count(*) FROM public.quotes WHERE currency = 'USD' GROUP BY 1, 2 ORDER BY 1, 2;

-- 2) DESHABILITAR: quitar «--» y ejecutar solo estas líneas.
-- UPDATE public.quote_currency_switch SET usd_publishing = false, note = 'motivo', updated_at = now() WHERE id
--   RETURNING usd_publishing, updated_at;

-- 3) HABILITAR de nuevo (cuando la causa esté corregida): quitar «--» y ejecutar solo estas líneas.
-- UPDATE public.quote_currency_switch SET usd_publishing = true, note = 'motivo', updated_at = now() WHERE id
--   RETURNING usd_publishing, updated_at;
