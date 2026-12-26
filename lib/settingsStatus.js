// lib/settingsStatus.js — N3-K1: qué información falta en Ajustes, calculado SOLO desde lo guardado (la fila de app_config): es igual al recargar,
// en otro navegador y para todo el equipo. Sin DOM ni red.
//
//   Sección       Dispara el aviso (punto naranja)                                                         Tipo
//   Empresa       falta nombre, teléfono, correo o dirección                                               obligatorio (no deja publicar)
//   Cotizaciones  algún tipo (Instalación, Servicio, Venta) quedaría sin términos o sin datos de pago      recomendado
//   Mensajes      vacío el asunto, cuerpo o WhatsApp de cotización o de recibo (salen en blanco)           recomendado
//   Conexiones    nunca: Google Calendar es opcional
//
// Cuentan como completos: IVA y vigencia (siempre tienen un valor válido), las plantillas predeterminadas, y las plantillas de renovación vacías
// (al enviar se usa su texto predeterminado). El logotipo es opcional.
import { resolveEffectiveTerms, resolveEffectiveBankInfo } from './quoteSnapshot'
import { QUOTE_TYPE_CARDS } from './quoteTypes'

const blank = (v) => !String(v ?? '').trim()

// Columnas de Ajustes que terminan escritas en el documento.
export const DOC_COLUMNS = ['company_name', 'phone', 'email', 'address', 'terms', 'terms_by_type', 'bank_info', 'bank_info_by_type']

const REQUIRED = [['company_name', 'nombre de la empresa'], ['phone', 'teléfono'], ['email', 'correo de la empresa'], ['address', 'dirección']]

const MESSAGES = [
  ['email_subject_template', 'asunto del correo de cotización'],
  ['email_body_template', 'cuerpo del correo de cotización'],
  ['whatsapp_template', 'WhatsApp de cotización'],
  ['receipt_email_subject_template', 'asunto del correo de recibo'],
  ['receipt_email_body_template', 'cuerpo del correo de recibo'],
  ['receipt_whatsapp_template', 'WhatsApp de recibo'],
]

// Datos obligatorios de Empresa que faltan. Sin ellos no se publica ninguna cotización.
export function missingRequired(config) {
  return config ? REQUIRED.filter(([k]) => blank(config[k])).map(([, label]) => label) : []
}

// Información recomendada que NO llevaría una cotización de este tipo (misma resolución que usa el documento).
export function quoteGaps(config, quoteType) {
  if (!config) return []
  const out = []
  if (!resolveEffectiveTerms(config, quoteType || null)) out.push('términos y condiciones')
  if (!resolveEffectiveBankInfo(config, quoteType || null)) out.push('datos de pago')
  return out
}

function quoteSectionGaps(row) {
  const out = []
  for (const [label, resolve] of [['términos y condiciones', resolveEffectiveTerms], ['datos de pago', resolveEffectiveBankInfo]]) {
    const without = QUOTE_TYPE_CARDS.filter((t) => !resolve(row, t.value))
    if (!without.length) continue
    out.push(without.length === QUOTE_TYPE_CARDS.length ? label : `${label} (${without.map((t) => t.label).join(', ')})`)
  }
  return out
}

// → { empresa?: [...], cotizaciones?: [...], mensajes?: [...] } — solo las secciones a las que les falta algo.
export function sectionGaps(row) {
  if (!row) return {}
  const found = {
    empresa: missingRequired(row),
    cotizaciones: quoteSectionGaps(row),
    // Solo columnas que existen en la fila: una base sin la columna no puede pedir que se llene.
    mensajes: MESSAGES.filter(([k]) => k in row && blank(row[k])).map(([, label]) => label),
  }
  return Object.fromEntries(Object.entries(found).filter(([, items]) => items.length))
}

export const sentenceList = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`)

export const companyBlockText = (missing) => `No se puede publicar: en Ajustes → Empresa falta ${sentenceList(missing)}.`
