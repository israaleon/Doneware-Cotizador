// lib/fiscalDisplay.js — presentación de los datos fiscales del cliente (Tipo de persona, Régimen fiscal, RFC) en listas, resúmenes, servicios y PDF.
// Funciones puras. Siempre parten de los datos GUARDADOS en la cotización (client_snapshot de la fila, de su revisión publicada o del recibo): nunca
// consultan la ficha actual del cliente ni la configuración. Lo que falta se omite (no hay renglón vacío ni «No disponible»).
import { KIND_LABELS, normalizeKind, normalizeRfc, parseRegimen, regimenByClave, regimenLabel } from './fiscalData'

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)

// { kind, kindLabel, razonSocial, regimen, regimenClave, rfc }: cadenas ('' si falta). `regimen` = «clave · descripción oficial» si la clave es del catálogo;
// un valor histórico libre se muestra tal como se guardó (no se interpreta ni se reemplaza).
export function fiscalOf(clientSnapshot) {
  const cs = isObject(clientSnapshot) ? clientSnapshot : {}
  const kind = normalizeKind(cs.kind)
  const parsed = parseRegimen(cs.regimen_fiscal)
  const entry = parsed.known ? regimenByClave(parsed.clave) : null
  return {
    kind,
    kindLabel: kind ? KIND_LABELS[kind] : '',
    razonSocial: typeof cs.razon_social === 'string' ? cs.razon_social.trim() : '',
    regimen: entry ? regimenLabel(entry) : parsed.text,
    regimenClave: parsed.known ? parsed.clave : '',
    rfc: normalizeRfc(cs.rfc),
  }
}

// Renglones del detalle completo (modal, fichas, PDF): solo los que tienen valor, en el orden Tipo de persona · Régimen fiscal · RFC.
export function fiscalLines(clientSnapshot) {
  const f = fiscalOf(clientSnapshot)
  return [
    ['kind', 'Tipo de persona', f.kindLabel],
    ['regimen', 'Régimen fiscal', f.regimen],
    ['rfc', 'RFC', f.rfc],
  ].filter(([, , value]) => value).map(([key, label, value]) => ({ key, label, value }))
}

// Línea compacta de listas: «Persona · RFC <RFC> · Rég. 612». Un régimen histórico sin clave se abrevia con su texto (la lista lo recorta con «…»).
// `title` = el detalle completo, para el aviso al pasar el cursor.
export function fiscalCompact(clientSnapshot) {
  const f = fiscalOf(clientSnapshot)
  const parts = []
  if (f.kindLabel) parts.push(f.kindLabel)
  if (f.rfc) parts.push(`RFC ${f.rfc}`)
  if (f.regimenClave) parts.push(`Rég. ${f.regimenClave}`)
  else if (f.regimen) parts.push(`Rég. ${f.regimen}`)
  const title = fiscalLines(clientSnapshot).map((l) => `${l.label}: ${l.value}`).join(' · ')
  return { text: parts.join(' · '), title, empty: !parts.length }
}

// Datos del cliente guardados con una cotización: la revisión publicada manda (es lo que ve el cliente); sin ella, la propia fila. Un recibo trae el suyo.
export function clientSnapshotOf(row) {
  if (!isObject(row)) return null
  if (row.content_revision && isObject(row.published_snapshot) && isObject(row.published_snapshot.client_snapshot)) return row.published_snapshot.client_snapshot
  return isObject(row.client_snapshot) ? row.client_snapshot : null
}
