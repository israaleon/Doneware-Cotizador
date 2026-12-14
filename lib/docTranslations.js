// lib/docTranslations.js
// Columnas de idioma que se envían a `quotes`. La traducción automática quedó DIFERIDA (fuera de esta entrega): no hay proveedor, ni ruta, ni
// preparación de textos en inglés. Toda versión nueva se publica en español (MXN o USD; la moneda se identifica expresamente en el documento).
//
// La estructura interna de idioma (quotes.doc_lang / doc_lang_data, snapshot v3 y los textos fijos de lib/docText.js) se CONSERVA para que las
// revisiones históricas ya publicadas en inglés (si las hubiera) sigan mostrándose igual. Una fila que hoy es inglés recibe su nueva versión en español.
export function languageColumns(row) {
  if (row && row.doc_lang === 'en') return { doc_lang: 'es', doc_lang_data: null }
  return {} // español: no se envía nada (la fila queda como siempre; la aplicación funciona aunque la columna aún no exista)
}
