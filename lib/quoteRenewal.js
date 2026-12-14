// lib/quoteRenewal.js
// «Renovar vigencia» — publica una REVISIÓN NUEVA de la misma cotización con el contenido intacto y una nueva fecha de vencimiento.
//
// Qué conserva y qué cambia:
//   · Mismo registro, mismo folio, mismo identificador y MISMO enlace estable (ensure_quote_acceptance_token es idempotente).
//   · Contenido, moneda, idioma y traducciones congeladas: se toman tal cual de la fila publicada (no se traduce de nuevo).
//   · Cambia solo valid_days (y, por el trigger de la base, valid_until), el PDF (revisión nueva; los anteriores no se tocan) y el snapshot.
//   · Si el enlace estaba revocado NO se reactiva: la publicación se detiene (token_revoked) igual que en una edición.
//
// La publicación es la de SIEMPRE (lib/quotePublication.js): Storage antes del CAS, CAS sobre la revisión base, verificación de lo que devolvió
// PostgreSQL. La renovación «se activa» únicamente cuando esa verificación confirma; ante un error o una respuesta perdida, `recoverRenewal`
// consulta la verdad de la base para no duplicar ni dar por hecho lo que no se confirmó.
import { isPrecontractual } from './quoteLifecycle'
import { validDaysForNewValidity, isAcceptableNewValidity } from './quoteValidity'

// Columnas de la fila publicada que forman el contenido de la revisión (las mismas que arma Cotizar al guardar). client_id y el resto de la fila no cambian.
export const RENEWAL_FIELDS = [
  'client_name', 'client_phone', 'client_email', 'client_address', 'client_snapshot', 'company_snapshot',
  'items', 'discount_type', 'discount_value', 'discount', 'subtotal', 'iva', 'iva_rate', 'apply_iva', 'total',
  'install_time_value', 'install_time_unit', 'notes', 'quote_type', 'requires_service', 'service_address',
  'currency', 'fx_usd_mxn', 'discount_fx', 'doc_lang', 'doc_lang_data',
]

export function buildRenewalPayload(row, validDays) {
  const payload = {}
  for (const k of RENEWAL_FIELDS) payload[k] = row[k] === undefined ? null : row[k]
  payload.valid_days = validDays
  return payload
}

function fail(code, message, extra = {}) { return { ok: false, code, message, ...extra } }

// → { ok:true, row, blob, revision, validUntil, warnings } | { ok:false, code, message, row? }
export async function renewQuoteValidity({ row, targetYmd, config, publish, now = Date.now() }) {
  if (!row || !row.id) return fail('invalid_input', 'No hay una cotización para renovar.')
  if (!isPrecontractual(row) || row.status !== 'cotizacion') return fail('not_renewable', 'Solo se puede renovar una cotización que sigue pendiente (no aceptada ni cancelada).')
  if (!row.content_revision || !row.published_snapshot) return fail('not_published', 'Esta cotización nunca se publicó; ábrela con «Editar cotización» para publicarla.')
  if (!isAcceptableNewValidity(targetYmd, now)) return fail('invalid_validity', 'Elige una fecha de vencimiento de hoy en adelante.')
  const validDays = validDaysForNewValidity(row.created_at, targetYmd, now)
  if (validDays === null) return fail('invalid_validity', 'No se pudo calcular la nueva vigencia; no se publicó nada.')
  let result
  try {
    result = await publish({ row, payload: buildRenewalPayload(row, validDays), config, renew: true })
  } catch (e) {
    return fail('unexpected', 'Error inesperado al publicar: ' + (e && e.message ? e.message : e) + '.', { unknown: true })
  }
  if (!result || !result.ok) {
    const code = result && result.code ? result.code : 'unknown'
    // Estos códigos significan que la base PUDO haber aplicado el cambio: no se debe reintentar a ciegas, primero se verifica.
    const ambiguous = ['db_error', 'verification_failed', 'unexpected'].includes(code)
    // «conflict_revision» también puede ser NUESTRA propia publicación: si la respuesta se perdió y la petición se repitió, la segunda ve la revisión ya cambiada (0 filas).
    // No se puede afirmar que fue «otra edición»: se verifica contra la base (recoverRenewal) en vez de pedir recargar a ciegas.
    if (code === 'conflict_revision') return fail(code, 'No se pudo confirmar si la renovación se aplicó: la cotización ya tiene una versión más reciente que la que se leyó (puede ser esta misma renovación, cuya respuesta se perdió, u otra edición). Pulsa «Verificar resultado»: no se publicará nada de nuevo.', { row: result && result.row, unknown: true })
    return fail(code, (result && result.message) || 'La renovación no se completó.', { row: result && result.row, unknown: ambiguous })
  }
  return { ok: true, row: result.row, blob: result.blob, revision: result.revision, validUntil: result.row.valid_until, warnings: result.warnings || [] }
}

// Tras un error o una respuesta perdida: ¿llegó a publicarse la renovación? (solo lectura; nunca publica)
//   'published'     → la base ya tiene otra revisión con la vigencia pedida: se da por hecha, SIN volver a publicar (no hay duplicado).
//   'not_published' → sigue la revisión base: reintentar es seguro (el CAS exige la misma revisión base, así que no puede duplicar).
//   'changed'       → otra edición o una aceptación cambió la cotización mientras tanto; se debe recargar.
//   'unknown'       → no se pudo consultar.
export async function recoverRenewal({ quoteId, baseRevision, targetYmd, fetchRow }) {
  let row
  try { row = await fetchRow(quoteId) } catch { return { state: 'unknown' } }
  if (!row) return { state: 'unknown' }
  if (row.lifecycle_status !== 'cotizacion') return { state: 'changed', row }
  if ((row.content_revision ?? null) === (baseRevision ?? null)) return { state: 'not_published', row }
  if (row.valid_until === targetYmd) return { state: 'published', row }
  return { state: 'changed', row }
}
