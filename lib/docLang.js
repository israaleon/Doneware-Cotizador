// lib/docLang.js
// Idioma de un DOCUMENTO (cotización o recibo): cuál es, cómo se formatean sus fechas e importes y cómo se resuelve su contenido
// capturado. Funciones puras, sin red ni Supabase. Los textos del sistema están en lib/docText.js.
//
// Reglas (decisiones aprobadas):
// - El idioma es el GUARDADO en el documento (`doc_lang`). NUNCA se deduce de la moneda ni de ningún otro dato: un documento sin
//   `doc_lang` (todos los anteriores) es español, también si está en USD; uno en inglés puede estar en MXN o en USD.
// - Contenido capturado por una persona (nombre del concepto, unidad fuera de la lista, notas, términos, datos de pago, lugar de
//   servicio): en inglés solo se imprime la traducción que escribió una persona, o la marca «sirve igual en inglés». Si falta,
//   NO se oculta ni se rellena con el español ni con una traducción automática: el documento se rechaza y se nombran los campos.
//
// Contrato PROVISIONAL de la traducción (lo define el bloque de captura): `rec.doc_lang_data`
//   { items: [{ name, unit }]   // paralelo a `rec.items` (misma posición)
//     notes, terms, bank_info, service_address }
// Cada valor es un texto traducido (string no vacío) o { same: true } («sirve igual en inglés»). Cualquier otro valor = falta.
// Este módulo es el único lugar que lee esa forma: si la captura la cambia, se adapta aquí.

import { formatMoney, formatMxnCode } from './currency'
import { DICT_VERSION, DOC_LANGS, isKnownDictVersion } from './docText'

export class MissingTranslationError extends Error {
  constructor(fields) {
    super('Faltan traducciones al inglés: ' + fields.join(', '))
    this.name = 'MissingTranslationError'
    this.code = 'doc_translation_missing'
    this.fields = fields
  }
}

// Idioma guardado del documento. Sin valor = español (documentos anteriores). Un valor desconocido es un error, no un español.
export function docLangOf(rec) {
  const v = rec && rec.doc_lang
  if (v === undefined || v === null || v === '') return 'es'
  if (!DOC_LANGS.includes(v)) throw new Error(`idioma de documento desconocido: ${v}`)
  return v
}

export function dictVersionOf(rec) {
  // La versión del diccionario viaja con las traducciones guardadas (doc_lang_data.dict_version); un valor explícito en la fila tiene prioridad.
  const v = rec && (rec.doc_dict_version ?? (rec.doc_lang_data && typeof rec.doc_lang_data === 'object' ? rec.doc_lang_data.dict_version : undefined))
  if (v === undefined || v === null || v === '') return DICT_VERSION
  if (!isKnownDictVersion(v)) throw new Error(`versión de diccionario desconocida: ${v}`)
  return Number(v)
}

// Importes: en español exactamente como siempre ($1,234.00 · USD 1,234.00). En inglés el peso se escribe con su código (nunca «$»).
export function formatMoneyDoc(v, currency, lang) {
  if (lang === 'en' && currency !== 'USD') return formatMxnCode(v)
  return formatMoney(v, currency)
}

// Fechas. Español: sin cambios respecto al código anterior (se mantienen en pdf.js / quoteRevision.js). Inglés: mes escrito, «Dec 7, 2026».
const EN_DATE = { month: 'short', day: 'numeric', year: 'numeric' }
export function formatDateEn(date, timeZone) {
  return new Date(date).toLocaleDateString('en-US', { ...EN_DATE, timeZone })
}
// «YYYY-MM-DD» (fecha de calendario de PostgreSQL) sin desplazarla por la zona horaria del navegador.
export function formatYmdEn(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '')
  if (!m) return null
  return formatDateEn(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])), 'UTC')
}

const isBlank = (s) => s === undefined || s === null || String(s).trim() === ''

// Resuelve UN contenido capturado. `missing` acumula las rutas de lo que falta (nunca se rellena en silencio).
export function resolveCaptured(lang, source, translation, field, missing) {
  if (lang !== 'en') return source
  if (isBlank(source)) return source // no hay nada que traducir
  if (translation && translation.same === true) return source
  if (typeof translation === 'string' && translation.trim() !== '') return translation
  missing.push(field)
  return source
}

// Unidad de un concepto: las de la lista del Catálogo salen del diccionario; cualquier otra es contenido capturado.
export function resolveUnit(lang, dict, unit, translation, field, missing) {
  if (lang !== 'en') return unit
  if (isBlank(unit)) return unit
  const listed = dict.units[String(unit).trim().toLowerCase()]
  if (listed) return listed
  return resolveCaptured(lang, unit, translation, field, missing)
}
