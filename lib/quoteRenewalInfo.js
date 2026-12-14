// lib/quoteRenewalInfo.js
// Marca de «cotización renovada / actualizada» de una revisión publicada — reglas PURAS (sin Supabase ni DOM).
//
// Una publicación es una RENOVACIÓN cuando una cotización ya publicada recibe una vigencia MÁS LARGA pedida desde hoy (diálogo «Renovar vigencia»,
// edición de una vencida, o «Renovar desde hoy» en una edición vigente). La marca viaja DENTRO del snapshot inmutable de esa revisión (y en la columna
// quotes.renewal), así que el PDF, la página pública y los mensajes dependen de la revisión publicada, no de la memoria de la pestaña.
//
//   kind 'validity' → solo cambió la fecha.   kind 'content' → además cambió el contenido (conceptos, importes, datos o condiciones).
//   kind 'update'   → ya había una renovación y después se cambió el contenido SIN ampliar la vigencia: «Cotización actualizada». Conserva el
//                     antecedente (renewed_on, previous_valid_until) y la fecha de vencimiento; no anuncia ninguna extensión.
//   Publicar después de renovar sin cambiar contenido ni ampliar la fecha conserva la marca tal cual.
//
// El servidor valida la marca (fase-n3e-renovacion-migracion.sql): updated_on es HOY en Ciudad de México, valid_until el que calculó la base,
// una actualización no amplía la vigencia y el antecedente no se puede quitar.

export const RENEWAL_KINDS = ['validity', 'content', 'update']
const MARK_KEYS = ['kind', 'updated_on', 'valid_until', 'previous_valid_until', 'renewed_on']
const YMD = /^\d{4}-\d{2}-\d{2}$/

const text = (v) => String(v ?? '').trim()
const num = (v) => (v === '' || v == null ? null : Number(v))

// Serialización estable (jsonb reordena las claves al guardar).
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}'
  return JSON.stringify(v ?? null)
}

// Solo lo que el cliente lee o acepta. Quedan fuera la vigencia y el logotipo.
export function contentFingerprint(d) {
  const company = { ...(d.company_snapshot || {}) }
  delete company.logo_url
  delete company.logo_storage_path
  const items = (Array.isArray(d.items) ? d.items : []).map((i) => [text(i.name), text(i.unit), num(i.qty), num(i.price), num(i.subtotal), text(i.item_type)])
  const usd = d.currency === 'USD'
  return stable({
    client: [text(d.client_name), text(d.client_phone), text(d.client_email), text(d.client_address)],
    items,
    money: [text(d.discount_type), num(d.discount_value) || 0, num(d.discount) || 0, num(d.subtotal), num(d.iva) || 0, num(d.iva_rate), d.apply_iva === true, num(d.total)],
    currency: [usd ? 'USD' : 'MXN', usd ? num(d.fx_usd_mxn) : null],
    notes: text(d.notes),
    install: [num(d.install_time_value), num(d.install_time_value) === null ? '' : text(d.install_time_unit)],
    service: [text(d.quote_type), d.requires_service === true, text(d.requires_service === true ? d.service_address : '')],
    company,
  })
}

// ¿Cambió el contenido entre la revisión publicada (fila) y lo que se va a publicar?
export function renewalKind(publishedRow, payload) {
  return contentFingerprint(publishedRow) === contentFingerprint(payload) ? 'validity' : 'content'
}

// ¿La fecha nueva alarga la vigencia publicada? Sin fecha anterior, cualquier fecha cuenta como nueva.
export function extendsValidity(previousValidUntil, validUntil) {
  return !YMD.test(previousValidUntil || '') || (YMD.test(validUntil || '') && validUntil > previousValidUntil)
}

// Marca de la revisión que se va a publicar, o null. row = fila publicada; renew = la persona pidió una vigencia nueva contada desde hoy.
export function buildRenewalMark({ row, payload, today, validUntil, renew = false }) {
  if (!YMD.test(today || '') || !YMD.test(validUntil || '')) return null
  if (renew && extendsValidity(row.valid_until, validUntil)) {
    return { kind: renewalKind(row, payload), updated_on: today, valid_until: validUntil, previous_valid_until: row.valid_until ?? null }
  }
  const before = renewalOf(row)
  if (!before) return null
  if (validUntil === row.valid_until && renewalKind(row, payload) === 'validity') return before // nada que anunciar: la marca no cambia
  return { kind: 'update', updated_on: today, valid_until: validUntil, previous_valid_until: before.previous_valid_until ?? null, renewed_on: before.renewed_on || before.updated_on }
}

// Marca bien formada de un registro o snapshot, o null. Nunca se «deduce» una renovación de las fechas.
export function renewalOf(rec) {
  const r = rec && rec.renewal
  if (!r || typeof r !== 'object' || !RENEWAL_KINDS.includes(r.kind) || !YMD.test(r.updated_on || '') || !YMD.test(r.valid_until || '')) return null
  if (r.kind === 'update' && !YMD.test(r.renewed_on || '')) return null
  return r
}

// Marca de la revisión VIGENTE publicada (la que ven el cliente y el PDF).
export function publishedRenewalOf(rec) {
  return rec && rec.content_revision ? renewalOf(rec.published_snapshot) : null
}

// La base devuelve la marca con las claves en otro orden: se compara campo por campo.
export function sameRenewal(a, b) {
  if (!a || !b) return !a && !b
  return MARK_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null))
}

// Días entre dos fechas 'YYYY-MM-DD' (b - a), o null.
export function daysBetween(a, b) {
  if (!YMD.test(a || '') || !YMD.test(b || '')) return null
  const utc = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) }
  return Math.round((utc(b) - utc(a)) / 86400000)
}

// Nombre del archivo: una revisión renovada o actualizada no se confunde en Descargas con el PDF anterior de la misma cotización.
export function quotePdfFilename(rec) {
  const r = publishedRenewalOf(rec) || renewalOf(rec)
  return r ? `${rec.folio}-${r.kind === 'update' ? 'actualizada' : 'renovada'}-${r.updated_on}.pdf` : `${rec.folio}.pdf`
}
