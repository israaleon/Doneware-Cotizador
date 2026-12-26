// lib/settingsForm.js — N3-K1: lógica PURA de Ajustes (sin Supabase ni DOM).
// Cada campo del formulario tiene una «clave»: la columna de app_config, o `columna.tipo` para los textos por tipo de cotización. Con eso se sabe
// exactamente qué cambió la persona, qué cambió otra sesión y qué hay que escribir. Las columnas que no aparecen aquí (contadores de folio, datos
// fiscales y sitio web de la empresa, logo) nunca se envían desde el formulario.
import { RENEWAL_TEMPLATE_DEFAULTS } from './templates'

export const SECTIONS = [
  { id: 'empresa', label: 'Empresa', icon: 'building' },
  { id: 'cotizaciones', label: 'Cotizaciones', icon: 'quote' },
  { id: 'mensajes', label: 'Mensajes', icon: 'receipt' },
  { id: 'conexiones', label: 'Conexiones', icon: 'calendar' },
]
export const sectionById = (id) => SECTIONS.find((s) => s.id === id) || null

export const QUOTE_TYPES = [
  { key: 'instalacion', label: 'Instalación' },
  { key: 'servicio', label: 'Servicio' },
  { key: 'venta', label: 'Venta de productos' },
]

const text = (key, section, label, extra = {}) => ({ key, column: key, section, label, type: 'text', ...extra })
const template = (key, section, label, part) => text(key, section, label, { template: part, multiline: part !== 'subject' })

export const RENEWAL_GROUPS = [
  { prefix: 'renewal_', title: 'Solo se renovó la vigencia' },
  { prefix: 'renewal_content_', title: 'Se actualizó el contenido y la vigencia' },
  { prefix: 'renewal_update_', title: 'Renovada antes: se actualizó el contenido sin ampliar la vigencia' },
]
export const TEMPLATE_PARTS = [
  { suffix: 'email_subject_template', label: 'Asunto del correo', part: 'subject' },
  { suffix: 'email_body_template', label: 'Cuerpo del correo', part: 'body' },
  { suffix: 'whatsapp_template', label: 'Mensaje de WhatsApp', part: 'whatsapp' },
]

export const FIELDS = [
  text('company_name', 'empresa', 'Nombre de la empresa', { required: 'Escribe el nombre de la empresa.' }),
  text('phone', 'empresa', 'Teléfono', { required: 'Escribe el teléfono (10 dígitos).' }),
  text('email', 'empresa', 'Correo de la empresa', { required: 'Escribe el correo de la empresa.' }), // en el PDF la etiqueta sigue siendo «Correo» (lib/docText.js)
  text('address', 'empresa', 'Dirección', { required: 'Escribe la dirección.' }),
  { key: 'apply_iva', column: 'apply_iva', section: 'cotizaciones', label: 'Aplicar IVA', type: 'bool' },
  { key: 'iva_rate', column: 'iva_rate', section: 'cotizaciones', label: 'Porcentaje de IVA', type: 'number' },
  { key: 'valid_days', column: 'valid_days', section: 'cotizaciones', label: 'Vigencia por defecto (días)', type: 'number' },
  text('terms', 'cotizaciones', 'Términos y condiciones', { multiline: true }),
  text('bank_info', 'cotizaciones', 'Datos de pago', { multiline: true }),
  ...QUOTE_TYPES.flatMap((t) => [
    { key: `terms_by_type.${t.key}`, column: 'terms_by_type', sub: t.key, section: 'cotizaciones', label: `Términos específicos · ${t.label}`, type: 'typed', multiline: true },
    { key: `bank_info_by_type.${t.key}`, column: 'bank_info_by_type', sub: t.key, section: 'cotizaciones', label: `Datos de pago específicos · ${t.label}`, type: 'typed', multiline: true },
  ]),
  ...TEMPLATE_PARTS.map((p) => template(p.suffix, 'mensajes', `Cotización · ${p.label}`, p.part)),
  ...RENEWAL_GROUPS.flatMap((g) => TEMPLATE_PARTS.map((p) => ({ ...template(g.prefix + p.suffix, 'mensajes', `${g.title} · ${p.label}`, p.part), renewal: true }))),
  ...TEMPLATE_PARTS.map((p) => template('receipt_' + p.suffix, 'mensajes', `Recibo · ${p.label}`, p.part)),
]
const BY_KEY = new Map(FIELDS.map((f) => [f.key, f]))
export const fieldByKey = (key) => BY_KEY.get(key) || null

// Solo se ofrecen los campos cuya columna existe en la fila leída (una base sin la actualización de plantillas de renovación no las muestra ni las escribe).
export const availableFields = (row) => FIELDS.filter((f) => !!row && f.column in row)

const lf = (v) => String(v ?? '').replace(/\r\n/g, '\n')

// Valor de un campo tal como está guardado, en la forma que usa el formulario.
export function readValue(row, key) {
  const f = BY_KEY.get(key)
  if (!f || !row) return ''
  if (f.type === 'bool') return !!row[f.column]
  if (f.type === 'typed') return lf(row[f.column]?.[f.sub])
  return lf(row[f.column])
}

export function toForm(row) {
  const out = {}
  for (const f of availableFields(row)) out[f.key] = readValue(row, f.key)
  return out
}

// Forma comparable: dos valores con la misma forma no son un cambio (null y '' son lo mismo; 16 y «16.0» también; los textos por tipo se guardan recortados).
export function canon(key, value) {
  const f = BY_KEY.get(key)
  if (!f) return value
  if (f.type === 'bool') return !!value
  if (f.type === 'typed') return lf(value).trim()
  if (f.type === 'number') {
    const s = lf(value).trim().replace(',', '.')
    return s !== '' && Number.isFinite(Number(s)) ? String(Number(s)) : s
  }
  return lf(value)
}
export const same = (key, a, b) => canon(key, a) === canon(key, b)

export const dirtyKeys = (base, form, section) => Object.keys(form || {}).filter((k) => (!section || BY_KEY.get(k).section === section) && !same(k, base[k], form[k]))

// ---------- Validación ----------
// Datos de la empresa: todos obligatorios; al guardar la sección se revisan los cuatro, se hayan tocado o no. En las demás secciones solo se revisa
// lo que se va a guardar: un valor antiguo que no se toca no bloquea los demás.
const EMAIL_RE = /^[^\s@,;]+@(?:[^\s@.,;]+\.)+[^\s@.,;]{2,}$/
export const PHONE_DIGITS = 10
const PHONE_RE = new RegExp(`^\\d{${PHONE_DIGITS}}$`)
export function fieldError(key, value) {
  const s = lf(value).trim()
  const f = BY_KEY.get(key)
  if (f?.required && s === '') return f.required
  if (key === 'phone' && !PHONE_RE.test(s)) return 'El teléfono debe tener exactamente 10 dígitos, sin espacios, letras ni signos.'
  if (key === 'email' && !EMAIL_RE.test(s)) return 'Escribe un correo válido, por ejemplo nombre@empresa.com.'
  if (key === 'iva_rate') {
    if (s === '') return 'Escribe el porcentaje de IVA (de 0 a 100). Si no cobras IVA, desmarca «Aplicar IVA».'
    const n = Number(s.replace(',', '.'))
    if (!Number.isFinite(n) || n < 0 || n > 100) return 'El IVA debe ser un número entre 0 y 100.'
  }
  if (key === 'valid_days') {
    if (s === '') return 'Escribe cuántos días dura la vigencia (1 o más).'
    if (!/^\d+$/.test(s) || Number(s) < 1) return 'La vigencia debe ser un número entero de 1 o más días.'
  }
  return ''
}

// Errores de una sección al guardar, en el orden en que se ven los campos.
export function sectionErrors(section, base, form) {
  const keys = section === 'empresa' ? Object.keys(form).filter((k) => BY_KEY.get(k).section === section) : dirtyKeys(base, form, section)
  const out = {}
  for (const k of keys) { const e = fieldError(k, form[k]); if (e) out[k] = e }
  return out
}

// Los datos de la empresa se guardan sin espacios al principio ni al final.
export function trimRequired(form) {
  const out = { ...form }
  for (const f of FIELDS) if (f.required && f.key in out) out[f.key] = lf(out[f.key]).trim()
  return out
}

// ---------- Teléfono: el campo solo admite dígitos (se guardan tal cual, con sus ceros iniciales) ----------
// Al pegar se quitan los separadores habituales (espacios, guiones y paréntesis). Cualquier otra cosa (letras, «+», punto decimal) o más de 10
// dígitos no entra y se dice por qué: nunca se recorta en silencio. Un número guardado antes con otros caracteres se muestra como está.
export const PHONE_NOTES = {
  chars: 'Solo números: 10 dígitos, sin letras, signos ni decimales.',
  long: 'El teléfono lleva 10 dígitos; ya no caben más.',
  pasteChars: 'No se pegó: el texto tiene letras, signos o decimales.',
  pasteLong: 'No se pegó: quedarían más de 10 dígitos.',
  old: 'El número guardado tiene espacios o signos: bórralo y escribe solo los 10 dígitos.',
}
const stripSeparators = (v) => v.replace(/[\s()\-‐-―]/g, '')
const DIGITS_RE = new RegExp(`^\\d{0,${PHONE_DIGITS}}$`)
const onlyRemoves = (next, prev) => { let i = 0; for (const c of prev) if (c === next[i]) i += 1; return i === next.length }

export function phoneEdit(prev, next) {
  if (DIGITS_RE.test(next) || (next.length < prev.length && onlyRemoves(next, prev))) return { value: next, note: '' }
  // Relleno automático o arrastre: entra de golpe, igual que un pegado.
  if (next.length !== prev.length + 1 && DIGITS_RE.test(stripSeparators(next))) return { value: stripSeparators(next), note: '' }
  if (/^\d+$/.test(next)) return { value: prev, note: PHONE_NOTES.long }
  return { value: prev, note: /^\d*$/.test(prev) ? PHONE_NOTES.chars : PHONE_NOTES.old }
}

export function phonePaste(prev, pasted, start = prev.length, end = start) {
  const clean = stripSeparators(String(pasted ?? '').trim())
  if (!/^\d+$/.test(clean)) return { value: prev, note: PHONE_NOTES.pasteChars }
  const next = prev.slice(0, start) + clean + prev.slice(end)
  if (DIGITS_RE.test(next)) return { value: next, note: '' }
  return { value: prev, note: /^\d+$/.test(next) ? PHONE_NOTES.pasteLong : PHONE_NOTES.old }
}

export const KNOWN_VARIABLES = ['{cliente}', '{empresa}', '{folio}', '{tipo}', '{Tipo}', '{total}', '{vigencia}', '{telefono_empresa}', '{referencia}', '{link}', '{fecha_vencimiento}']
export const unknownVariables = (value) => [...new Set(lf(value).match(/\{[^{}\n]*\}/g) || [])].filter((v) => !KNOWN_VARIABLES.includes(v))

// Avisos que NO bloquean el guardado.
export function fieldWarning(key, value) {
  const f = BY_KEY.get(key)
  if (!f) return ''
  if (!f.template) return ''
  const unknown = unknownVariables(value)
  if (unknown.length) return `Variable desconocida: ${unknown.join(', ')}. Se enviará tal cual, sin reemplazarse.`
  if (!lf(value).trim()) return f.renewal ? '' : 'Vacío: el mensaje saldrá sin este texto.'
  return ''
}
export const renewalPlaceholder = (key) => RENEWAL_TEMPLATE_DEFAULTS[key] || ''

// ---------- Lo que se escribe ----------
function columnValue(field, value) {
  if (field.type === 'bool') return !!value
  if (field.type === 'number') return Number(lf(value).trim().replace(',', '.'))
  return lf(value)
}

// Parche con SOLO las columnas de `keys`. En los textos por tipo se parte de lo guardado AHORA (`fresh`) y se tocan únicamente los tipos cambiados:
// vacío elimina la clave; cualquier otra clave (incluida una futura o desconocida) se conserva tal cual.
export function buildPatch(fresh, form, keys) {
  const patch = {}
  for (const key of keys) {
    const f = BY_KEY.get(key)
    if (!f || !(f.column in fresh)) continue
    if (f.type !== 'typed') { patch[f.column] = columnValue(f, form[key]); continue }
    const next = patch[f.column] || { ...(fresh[f.column] || {}) }
    const v = lf(form[key]).trim()
    if (v) next[f.sub] = v
    else delete next[f.sub]
    patch[f.column] = next
  }
  return patch
}

// ¿Qué cambió OTRA sesión en lo que yo quiero guardar? `seen` son los valores ajenos que la persona ya vio y decidió reemplazar.
export function findConflicts(base, fresh, form, keys, seen = {}) {
  return keys
    .filter((k) => {
      const theirs = readValue(fresh, k)
      if (same(k, theirs, base[k]) || same(k, theirs, form[k])) return false
      return !(k in seen) || !same(k, theirs, seen[k])
    })
    .map((k) => ({ key: k, label: BY_KEY.get(k).label, mine: form[k], theirs: readValue(fresh, k) }))
}

// Después de guardar (o de recargar): lo que no está pendiente toma lo de la base; lo pendiente conserva su punto de partida para seguir detectando conflictos.
export function rebase(row, base, form, pending) {
  const fresh = toForm(row)
  const nextBase = { ...fresh }
  const nextForm = { ...fresh }
  for (const k of pending) { nextBase[k] = base[k]; nextForm[k] = form[k] }
  return { base: nextBase, form: nextForm }
}
