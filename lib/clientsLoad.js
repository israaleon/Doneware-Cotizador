// lib/clientsLoad.js — carga de Clientes (lista y ficha) separada de la pantalla para poder probarla sin React.
//
// Antes, la lista y la ficha descartaban el `error` de sus consultas: si fallaba la lectura de clientes se pintaba «No hay clientes que coincidan», y si fallaba
// la de un cliente la ficha se quedaba en «Cargando…» para siempre. Aquí cada carga devuelve o los datos completos o el fallo (nunca lanza, nunca entrega
// datos parciales presentados como completos). Solo lecturas: no escribe nada.

export const CLIENTS_LOAD_ERROR_MESSAGE = 'No se pudo cargar la lista de clientes. Revisa tu conexión e inténtalo de nuevo.'
export const CLIENT_LOAD_ERROR_MESSAGE = 'No se pudo cargar la ficha de este cliente. Revisa tu conexión e inténtalo de nuevo.'
export const CLIENT_NOT_FOUND_MESSAGE = 'No encontramos este cliente. Puede que se haya eliminado.'
export const CLIENT_REFRESH_ERROR_MESSAGE = 'No se pudo actualizar la ficha. Lo que ves puede estar desactualizado: pulsa «Reintentar».'

const CODE_RE = /^[A-Za-z0-9_]{1,12}$/
const safeStatus = (s) => (Number.isInteger(s) && s >= 0 && s <= 599 ? s : 0)
const safeCode = (c) => (typeof c === 'string' && CODE_RE.test(c) ? c : 'none')

async function run(op, make) {
  try {
    const res = await make()
    if (!res || res.error) return { op, status: safeStatus(res?.status), code: safeCode(res?.error?.code), failed: true }
    return { op, data: res.data, count: res.count }
  } catch {
    return { op, status: 0, code: 'EXC', failed: true }
  }
}
const lite = (r) => ({ op: r.op, status: r.status, code: r.code })

// Lista: todos los clientes (el estado y la búsqueda se aplican en pantalla). `total` = total real según la base (PostgREST corta a 1000 filas).
export async function loadClientList(client) {
  const r = await run('clients', () => client.from('clients').select('*', { count: 'exact' }).order('name'))
  if (r.failed) return { ok: false, failures: [lite(r)] }
  if (!Array.isArray(r.data)) return { ok: false, failures: [{ op: 'clients', status: 0, code: 'EMPTY' }] }
  const total = Number.isInteger(r.count) && r.count >= r.data.length ? r.count : r.data.length
  return { ok: true, clients: r.data, total }
}

// Ficha: el cliente es obligatorio (sin él → «no encontrado» o error); la configuración de empresa solo se usa para el PDF, así que su fallo NO bloquea la
// ficha (config = null y la descarga lo avisa); direcciones, contactos y cotizaciones sí son todo-o-nada para no pintar «Sin direcciones» por un fallo.
export async function loadClientDetail(client, id) {
  const [c, cfg, addr, cont, qs] = await Promise.all([
    run('client', () => client.from('clients').select('*').eq('id', id).single()),
    run('app_config', () => client.from('app_config').select('*').eq('id', 1).single()),
    run('addresses', () => client.from('client_addresses').select('*').eq('client_id', id).order('created_at')),
    run('contacts', () => client.from('client_contacts').select('*').eq('client_id', id).order('created_at')),
    run('quotes', () => client.from('quotes').select('*').eq('client_id', id).eq('status', 'cotizacion').order('created_at', { ascending: false }).order('id', { ascending: false })),
  ])
  if (c.failed) return c.code === 'PGRST116' ? { ok: false, notFound: true, failures: [lite(c)] } : { ok: false, failures: [lite(c)] }
  if (!c.data || typeof c.data !== 'object' || Array.isArray(c.data)) return { ok: false, notFound: true, failures: [{ op: 'client', status: 0, code: 'EMPTY' }] }
  const failures = [addr, cont, qs].filter((r) => r.failed || !Array.isArray(r.data)).map((r) => (r.failed ? lite(r) : { op: r.op, status: 0, code: 'EMPTY' }))
  if (failures.length) return { ok: false, failures }

  const quotes = qs.data
  const receiptsByFolio = {}
  const servicesByQuote = {}
  const folios = quotes.map((q) => q.folio)
  const ids = quotes.map((q) => q.id)
  const [recs, svcs] = await Promise.all([
    folios.length ? run('receipts', () => client.from('quotes').select('*').eq('status', 'recibo').in('related_folio', folios)) : null,
    ids.length ? run('services', () => client.from('services').select('*').in('quote_id', ids)) : null,
  ])
  const second = [recs, svcs].filter(Boolean).filter((r) => r.failed || !Array.isArray(r.data))
  if (second.length) return { ok: false, failures: second.map((r) => (r.failed ? lite(r) : { op: r.op, status: 0, code: 'EMPTY' })) }
  ;(recs?.data || []).forEach((r) => { receiptsByFolio[r.related_folio] = r })
  ;(svcs?.data || []).forEach((s) => { servicesByQuote[s.quote_id] = s })

  return {
    ok: true, client: c.data, config: cfg.failed || !cfg.data || Number(cfg.data.id) !== 1 ? null : cfg.data,
    addresses: addr.data, contacts: cont.data, quotes, receiptsByFolio, servicesByQuote,
  }
}

// Diagnóstico: lista blanca mínima (operación, estado HTTP y código). Nunca mensajes crudos, sesiones, cabeceras, URLs ni cuerpos de respuesta.
const KNOWN_OPS = ['clients', 'client', 'app_config', 'addresses', 'contacts', 'quotes', 'receipts', 'services']
export function logClientsFailures(failures, log = console.error) {
  for (const f of failures || []) {
    const op = KNOWN_OPS.includes(f?.op) ? f.op : 'unknown'
    log(`[clientes] fallo de carga: ${op} · estado ${safeStatus(f?.status)} · código ${safeCode(f?.code)}`)
  }
}
