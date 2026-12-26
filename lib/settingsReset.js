// lib/settingsReset.js — N3-K1: «Reiniciar ajustes predeterminados», por sección. Sin DOM; el cliente de Supabase se recibe (se prueba sin red).
// Solo escribe en app_config (la fila de Ajustes) y solo las columnas de la sección: nunca clientes, cotizaciones, catálogo, servicios ni archivos.
// (Conexiones no está aquí: borra la conexión de Google de quien lo pide, en app/api/google-oauth/disconnect.)
//
//   Sección       Se borra (queda vacío)                                             Vuelve a un valor predeterminado
//   Empresa       nombre, teléfono, correo, dirección y logotipo                     —
//   Cotizaciones  términos, datos de pago y los textos de los tres tipos             IVA activado, 16 %, vigencia 15 días
//   Mensajes      —                                                                  las 15 plantillas (cotización, renovación y recibo)
//
// No se tocan: folios, datos fiscales y sitio web de la empresa (no se capturan en Ajustes), ni textos por tipo de claves que la pantalla no muestra.
// El archivo del logotipo tampoco se elimina: documentos publicados pueden apuntar a él.
import { availableFields, buildPatch, fieldByKey, readValue, same } from './settingsForm'
import { readConfig, updateIfUnchanged } from './settingsSave'
import { RENEWAL_TEMPLATE_DEFAULTS } from './templates'

export const RESET_LABEL = 'Reiniciar ajustes predeterminados'

export const DEFAULT_VALUES = {
  apply_iva: true,
  iva_rate: '16',
  valid_days: '15',
  email_subject_template: 'Cotización {folio} de {empresa}',
  email_body_template: 'Hola {cliente}, te comparto la cotización {folio} por {total}.\nRevísala y acéptala aquí: {link}',
  whatsapp_template: 'Hola {cliente}, tu cotización {folio} por {total}. Revísala y acéptala aquí: {link}',
  receipt_email_subject_template: 'Recibo {folio} de {empresa}',
  receipt_email_body_template: 'Hola {cliente}, te comparto tu recibo {folio} por {total}.',
  receipt_whatsapp_template: 'Hola {cliente}, tu recibo {folio} por {total}.',
  ...RENEWAL_TEMPLATE_DEFAULTS,
}
export const defaultValue = (key) => (key in DEFAULT_VALUES ? DEFAULT_VALUES[key] : '')

export const RESET_ERRORS = {
  read: 'No se pudieron leer los ajustes vigentes, así que no se reinició nada.',
  write: 'No se pudo confirmar el reinicio. Revisa tu conexión y vuelve a intentarlo; repetirlo no causa daño.',
  rejected: 'La base no aceptó el cambio y no se reinició nada. Recarga la página y vuelve a intentarlo.',
}

const LOGO = 'logo_url'
const sectionKeys = (row, section) => availableFields(row).filter((f) => f.section === section).map((f) => f.key)

// ¿Qué cambió OTRA sesión en esta sección desde lo que la persona tiene a la vista? Reiniciar lo borraría sin que lo haya visto.
function resetConflicts(section, base, baseLogo, fresh, seen) {
  const out = []
  for (const key of sectionKeys(fresh, section)) {
    const theirs = readValue(fresh, key)
    if (same(key, theirs, base[key]) || same(key, theirs, defaultValue(key))) continue
    if (key in seen && same(key, theirs, seen[key])) continue
    out.push({ key, label: fieldByKey(key).label, theirs })
  }
  if (section === 'empresa') {
    const theirs = fresh[LOGO] || ''
    if (theirs && theirs !== baseLogo && seen[LOGO] !== theirs) out.push({ key: LOGO, label: 'Logotipo de empresa', theirs })
  }
  return out
}

// → { status:'ok', row, written } | { status:'conflict', conflicts, row } | { status:'error', message }
export async function resetSection({ db, section, base, baseLogo = '', seen = {} }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await readConfig(db)
    if (!current.ok) return { status: 'error', message: RESET_ERRORS.read }
    const fresh = current.row
    const conflicts = resetConflicts(section, base, baseLogo, fresh, seen)
    if (conflicts.length) return { status: 'conflict', conflicts, row: fresh }
    const keys = sectionKeys(fresh, section)
    const pending = keys.filter((k) => !same(k, readValue(fresh, k), defaultValue(k)))
    const form = Object.fromEntries(pending.map((k) => [k, defaultValue(k)]))
    const patch = buildPatch(fresh, form, pending)
    if (section === 'empresa' && fresh[LOGO]) patch[LOGO] = ''
    if (!Object.keys(patch).length) return { status: 'ok', row: fresh, written: [] }
    const res = await updateIfUnchanged(db, patch, fresh)
    if (res.error) return { status: 'error', message: RESET_ERRORS.write, detail: res.error }
    if (res.rows.length) return { status: 'ok', row: res.rows[0], written: Object.keys(patch) }
  }
  return { status: 'error', message: RESET_ERRORS.rejected }
}

// ---------- ¿Hay algo que reiniciar? ----------
// La sección ya está como la deja el reinicio: el botón no se muestra. Sale de lo guardado, así que no cambia al recargar, al saltar la guía ni
// desde otro navegador, y el botón vuelve en cuanto se guarda información distinta.
export function isResetState(section, row) {
  if (!row) return true
  if (section === 'empresa' && row[LOGO]) return false
  return sectionKeys(row, section).every((k) => same(k, readValue(row, k), defaultValue(k)))
}

// ---------- Documentos antiguos sin copia propia (se arman con los Ajustes vigentes al descargarlos) ----------
// → cuántos hay, o null si no se pudo averiguar.
export async function countLegacyDocuments(db) {
  try {
    const { data, error } = await db.from('quotes').select('status, receipt_format').is('company_snapshot', null).is('pdf_storage_path', null)
    if (error) return null
    return (data || []).filter((r) => !(r.status === 'recibo' && r.receipt_format !== null && r.receipt_format !== undefined)).length
  } catch {
    return null
  }
}
