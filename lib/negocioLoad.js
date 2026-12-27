// lib/negocioLoad.js — N4: lecturas de «Mi negocio». Solo SELECT sobre tablas y columnas existentes (quotes, services).
// Todo-o-nada, como lib/inicioLoad.js: o llegan TODAS las filas o se devuelve el fallo; nunca un total parcial (la base corta cada respuesta).
// Las cotizaciones eliminadas y sus servicios no llegan: los ocultan las políticas de lectura de la base.

export const NEGOCIO_LOAD_ERROR_MESSAGE = 'No se pudieron cargar tus cifras. Revisa tu conexión e inténtalo de nuevo.'
export const PAGE_ROWS = 1000
const MAX_PAGES = 200

export const QUOTE_COLUMNS = 'id, folio, status, related_folio, client_name, created_at, lifecycle_status, quote_type, currency, total, valid_until, cancelled_at'
export const SERVICE_COLUMNS = 'id, quote_id, status, start_at, duration_minutes, service_type, created_at'

const CODE_RE = /^[A-Za-z0-9_]{1,12}$/
const safeStatus = (s) => (Number.isInteger(s) && s >= 0 && s <= 599 ? s : 0)
const safeCode = (c) => (typeof c === 'string' && CODE_RE.test(c) ? c : 'none')

async function readAll(op, make) {
  const rows = new Map()
  let total = null
  let offset = 0
  try {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const res = await make().range(offset, offset + PAGE_ROWS - 1)
      if (!res || res.error) return { failure: { op, status: safeStatus(res && res.status), code: safeCode(res && res.error && res.error.code) } }
      if (!Array.isArray(res.data) || !Number.isInteger(res.count)) return { failure: { op, status: safeStatus(res.status), code: 'EMPTY' } }
      total = res.count
      for (const r of res.data) rows.set(r.id, r)
      offset += res.data.length
      if (!res.data.length || offset >= total) break
    }
  } catch {
    return { failure: { op, status: 0, code: 'EXC' } }
  }
  // Si algo cambió entre páginas y faltan filas, no se muestran cifras incompletas.
  if (rows.size < total) return { failure: { op, status: 0, code: 'PARTIAL' } }
  return { rows: [...rows.values()] }
}

// → { ok: true, data: { quotes, services } } | { ok: false, failures: [{ op, status, code }] }
export async function loadNegocioData(client) {
  const [q, s] = await Promise.all([
    readAll('quotes', () => client.from('quotes').select(QUOTE_COLUMNS, { count: 'exact' }).order('created_at', { ascending: false }).order('id', { ascending: false })),
    readAll('services', () => client.from('services').select(SERVICE_COLUMNS, { count: 'exact' }).order('created_at', { ascending: false }).order('id', { ascending: false })),
  ])
  const failures = [q, s].filter((r) => r.failure).map((r) => r.failure)
  if (failures.length) return { ok: false, failures }
  return { ok: true, data: { quotes: q.rows, services: s.rows } }
}

export function logNegocioFailures(failures, log = console.error) {
  const parts = (Array.isArray(failures) ? failures : []).map((f) => `${f && (f.op === 'quotes' || f.op === 'services') ? f.op : 'unknown'}=${safeStatus(f && f.status)}/${safeCode(f && f.code)}`)
  log(`[negocio] load_failed ${parts.join(' ')}`)
}
