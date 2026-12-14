// lib/quoteValidity.js
// Vigencia de una cotización — reglas PURAS (sin Supabase ni DOM), para decidir en pantalla lo que la base ya impone.
//
// CUÁNDO VENCE (regla única, la misma que aplica PostgreSQL en quote_acceptance_expires_at):
//   una cotización con valid_until = D se puede aceptar hasta que termina el día D en Ciudad de México.
//   Vence a las 00:00 (America/Mexico_City) del día D + 1; a partir de ese instante la aceptación se rechaza
//   en el SERVIDOR (accept_quote_by_token, reloj real de la base) y la página pública informa que venció.
// Esta librería solo REPLICA esa regla para mostrar «Vencida» y bloquear acciones; la autoridad es la base de datos.
//
// Una cotización aceptada (o cancelada) nunca pasa a «Vencida» por el paso del tiempo: solo las ofertas pendientes.
import { mexicoCityDate, computeValidUntilMX } from './quoteRevision'
import { isPrecontractual } from './quoteLifecycle'

const YMD = /^\d{4}-\d{2}-\d{2}$/

// 'YYYY-MM-DD' de hoy en Ciudad de México (o null si `now` no es una fecha válida).
export function todayMX(now = Date.now()) {
  return mexicoCityDate(now)
}

// ¿Ya pasó el día de vigencia? (hoy en CDMX > valid_until). null/ausente/mal formado → false (no se inventa un vencimiento).
export function isValidityPast(validUntil, now = Date.now()) {
  if (typeof validUntil !== 'string' || !YMD.test(validUntil)) return false
  const today = todayMX(now)
  return !!today && today > validUntil
}

// Oferta pendiente (cotización precontractual, aún sin aceptar ni cancelar) cuya vigencia ya pasó.
// Aceptadas, canceladas, recibos y documentos históricos: siempre false.
export function isExpiredOffer(rec, now = Date.now()) {
  if (!rec || rec.status !== 'cotizacion' || !isPrecontractual(rec)) return false
  return isValidityPast(rec.valid_until, now)
}

// Días de vigencia (contados desde el día de emisión, como siempre) que hacen que la cotización venza el día `targetYmd`.
// Es la única forma de elegir una nueva fecha sin tocar created_at ni abrir una columna nueva: valid_until = día de emisión + valid_days.
// → entero ≥ 1, o null si no se puede calcular o la fecha es anterior/igual al día de emisión.
export function daysForValidUntil(createdAt, targetYmd) {
  if (typeof targetYmd !== 'string' || !YMD.test(targetYmd)) return null
  const base = mexicoCityDate(createdAt)
  if (!base) return null
  const a = Date.UTC(...base.split('-').map((n, i) => (i === 1 ? Number(n) - 1 : Number(n))))
  const b = Date.UTC(...targetYmd.split('-').map((n, i) => (i === 1 ? Number(n) - 1 : Number(n))))
  const days = Math.round((b - a) / 86400000)
  return Number.isInteger(days) && days >= 1 ? days : null
}

// Fecha 'YYYY-MM-DD' que queda al sumar `n` días a HOY (Ciudad de México).
export function validUntilFromToday(n, now = Date.now()) {
  const k = Number(n)
  if (!Number.isInteger(k) || k < 0) return null
  const today = todayMX(now)
  if (!today) return null
  const [y, m, d] = today.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + k)).toISOString().slice(0, 10)
}

// Vigencia nueva contada desde HOY. «Hoy» lo fija el servidor (quote_today_mx, Ciudad de México); el reloj del navegador solo se usa si esa consulta no existe.
export const MAX_NEW_DAYS = 3650
export function addDaysYmd(ymd, n) {
  const k = Number(n)
  if (typeof ymd !== 'string' || !YMD.test(ymd) || n === '' || !Number.isInteger(k) || k < 1 || k > MAX_NEW_DAYS) return null
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + k)).toISOString().slice(0, 10)
}
export async function fetchServerToday(rpc, now = Date.now()) {
  try {
    const { data, error } = await rpc('quote_today_mx')
    if (!error && typeof data === 'string' && YMD.test(data)) return { today: data, source: 'server' }
  } catch { /* sin conexión o sin la función: se usa el reloj local y la base vuelve a validar al publicar */ }
  return { today: todayMX(now), source: 'local' }
}
// Instante de referencia dentro del día `ymd` de Ciudad de México (mediodía aproximado), para las reglas que reciben `now`.
export const instantOfDay = (ymd, now = Date.now()) => (typeof ymd === 'string' && YMD.test(ymd) && ymd !== todayMX(now) ? Date.parse(ymd + 'T18:00:00Z') : now)

// Una nueva vigencia solo es válida si su día es hoy o posterior (hoy sigue vigente hasta las 24:00 de CDMX).
export function isAcceptableNewValidity(targetYmd, now = Date.now()) {
  if (typeof targetYmd !== 'string' || !YMD.test(targetYmd)) return false
  const today = todayMX(now)
  return !!today && targetYmd >= today
}

// valid_days a escribir para que `valid_until` sea `targetYmd`. null si la fecha no es aceptable o no se puede calcular.
export function validDaysForNewValidity(createdAt, targetYmd, now = Date.now()) {
  if (!isAcceptableNewValidity(targetYmd, now)) return null
  const n = daysForValidUntil(createdAt, targetYmd)
  if (n === null) return null
  // Comprobación cruzada con la misma función que usa la publicación para imprimir el PDF.
  return computeValidUntilMX(createdAt, n) === targetYmd ? n : null
}

// 'YYYY-MM-DD' → texto para el personal (es-MX, sin depender de la zona del navegador).
export function formatYmdEs(ymd) {
  if (typeof ymd !== 'string' || !YMD.test(ymd)) return ''
  const [y, m, d] = ymd.split('-')
  return `${Number(d)}/${Number(m)}/${y}`
}

export const EXPIRED_PDF_BLOCK_MESSAGE =
  'Esta cotización está vencida: el PDF no se descarga ni se usa como oferta. Usa «Renovar vigencia» o «Editar cotización» para publicar una versión vigente. '
  + 'Los archivos que ya se descargaron o se enviaron como adjunto no se pueden invalidar.'

export const EXPIRED_LINK_SHARE_WARNING =
  'Esta cotización está vencida: el enlace sigue abriendo, pero muestra a tu cliente que la oferta venció y no permite aceptarla. '
  + '¿Preparar el mensaje de todos modos?'
