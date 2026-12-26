// lib/quoteSummary.js
// Resumen de SOLO LECTURA de una cotización: qué datos se muestran y de dónde salen (reglas puras) y las lecturas que lo alimentan.
// Nada se escribe ni se recalcula. Nada sale del catálogo ni de Ajustes actuales.
//
// Origen de los datos (kind):
//   published   → hay revisión publicada: TODO lo que ve el cliente sale de published_snapshot, no de las columnas de la fila.
//   unreadable  → hay revisión publicada pero su copia no está disponible: se muestra lo guardado en el registro, advirtiéndolo.
//   unpublished → cotización actual guardada sin ninguna publicación: no es una oferta vigente.
//   legacy      → registro anterior a las versiones publicadas: solo lo que conserva el propio registro.
// Lo que falta queda en null (la pantalla dice «No disponible»); nunca se completa con un cálculo.
import { resolveDocumentModel, showsServiceAddress } from './pdfModel'
import { publishedRenewalOf } from './quoteRenewalInfo'
import { isPrecontractual } from './quoteLifecycle'
import { fiscalLines } from './fiscalDisplay'
import { lineImage } from './quoteSnapshot'
import { SERVICE_STATUS_OPTIONS, SERVICE_STATUS_LABEL } from './serviceStatus'
import { syncViewOf } from './serviceSyncView'

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const text = (v) => String(v ?? '').trim()
const TIME_UNIT = { dias: 'días' }

export function summaryKind(row) {
  if (row.content_revision) return isObject(row.published_snapshot) ? 'published' : 'unreadable'
  return row.company_snapshot && isPrecontractual(row) ? 'unpublished' : 'legacy'
}

export function buildQuoteSummary(row) {
  const kind = summaryKind(row)
  const source = kind === 'published' ? row.published_snapshot : row
  // Mismo criterio que el PDF para cliente e importes; se muestran los textos capturados (sin traducción) y SIN configuración actual ({}).
  const model = resolveDocumentModel({ ...source, doc_lang: undefined, doc_lang_data: undefined, items: Array.isArray(source.items) ? source.items : [] }, {})
  return {
    kind,
    revisionCode: row.content_revision ? String(row.content_revision).slice(0, 8) : '',
    folio: row.folio,
    createdAt: source.created_at || row.created_at || null,
    validUntil: source.valid_until || null,
    validDays: num(source.valid_days),
    renewal: kind === 'published' ? publishedRenewalOf(row) : null,
    quoteType: source.quote_type || null,
    currency: model.currency,
    fxRate: num(model.fx_usd_mxn),
    client: {
      name: text(model.client.name), phone: text(model.client.phone), email: text(model.client.email), address: text(model.client.address),
      // Tipo de persona · Régimen fiscal · RFC guardados con ESTA versión (renglones sin valor omitidos); nunca la ficha actual del cliente.
      fiscal: fiscalLines(source.client_snapshot),
    },
    serviceAddress: showsServiceAddress(source) ? text(source.service_address) : '',
    // Imagen: la guardada en los conceptos de la versión que se muestra (`source`), nunca la actual del Catálogo. Los recibos conservan su presentación sin imágenes.
    items: model.items.map((it) => ({ name: text(it && it.name), unit: text(it && it.unit), qty: num(it && it.qty), price: num(it && it.price), subtotal: num(it && it.subtotal), ...(row.status === 'recibo' ? {} : lineImage(it)) })),
    totals: {
      subtotal: num(source.subtotal), discount: num(source.discount), discountType: source.discount_type || '', discountValue: num(source.discount_value),
      applyIva: source.apply_iva === true, ivaRate: num(source.iva_rate), iva: num(source.iva), total: num(source.total),
    },
    installTime: num(source.install_time_value) ? `${num(source.install_time_value)} ${TIME_UNIT[text(source.install_time_unit)] || text(source.install_time_unit)}`.trim() : '',
    notes: text(source.notes),
  }
}

// ---------- Servicios ----------
// Cada registro de servicio es independiente. El estado es SIEMPRE el guardado: una fecha programada es solo un dato, no implica «realizado».
const SERVICE_ORIGIN = { contratacion: 'Creado al aceptar la cotización', manual: 'Agregado manualmente' }
const originRank = (s) => (s.origin === 'contratacion' ? 0 : 1)

// Todos los servicios (ninguno se omite), con lo que distingue a cada uno. Primero el creado al aceptar; después por fecha, sin fecha al final.
export function describeServices(services) {
  return [...(services || [])]
    .sort((a, b) => originRank(a) - originRank(b) || String(a.start_at || '9').localeCompare(String(b.start_at || '9')) || String(a.id).localeCompare(String(b.id)))
    .map((s, i) => ({ id: s.id, number: i + 1, status: s.status, type: text(s.service_type) || 'Servicio', origin: SERVICE_ORIGIN[s.origin] || '', startAt: s.start_at || null, durationMinutes: s.duration_minutes ?? null, sync: syncViewOf(s) }))
}

// «2 servicios distintos: 1 pendiente de agendar · 1 agendado» (en el orden de los estados del sistema: lo pendiente primero).
export function serviceCountsText(services) {
  const list = services || []
  const parts = SERVICE_STATUS_OPTIONS
    .map(([status, label]) => [list.filter((s) => s.status === status).length, label.toLowerCase()])
    .filter(([n]) => n > 0)
  const unknown = list.filter((s) => !SERVICE_STATUS_LABEL[s.status]).length
  if (unknown) parts.push([unknown, 'con estado no reconocido'])
  return `${list.length} servicios distintos: ${parts.map(([n, label]) => `${n} ${label}`).join(' · ')}`
}

// ---------- Lecturas ----------
// client = cliente de supabase-js. { state: 'ready', row, services, receipts } | { state: 'missing' } | { state: 'error' }. Nunca lanza.
// receipts = null significa «no se pudo consultar» (distinto de «no hay»).
export async function loadQuoteSummary(client, id) {
  try {
    const q = await client.from('quotes').select('*').eq('id', id).maybeSingle()
    if (!q || q.error) return { state: 'error' }
    if (!q.data) return { state: 'missing' }
    const row = q.data
    const [s, r] = await Promise.all([
      client.from('services').select('id, quote_id, status, origin, service_type, start_at, duration_minutes, google_event_id, sync_status, sync_error, calendar_owner').eq('quote_id', id),
      client.from('quotes').select('id, folio, status, receipt_status, related_folio').eq('status', 'recibo').eq('related_folio', row.folio),
    ])
    if (!s || s.error || !Array.isArray(s.data)) return { state: 'error' } // sin los servicios no se puede decidir la acción principal
    return { state: 'ready', row, services: s.data, receipts: !r || r.error || !Array.isArray(r.data) ? null : r.data }
  } catch {
    return { state: 'error' }
  }
}

// Cambios guardados sin publicar = un borrador PRIVADO y abierto cuya cotización de origen es esta (lib/quoteDrafts.js).
//   { state: 'none' } | { state: 'found', updatedAt } | { state: 'unknown' } (no se pudo comprobar)
const PAGE = 50
const MAX_PAGES = 10
export async function findUnpublishedDraft(api, quoteId) {
  try {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const res = await api.listDrafts({ page, pageSize: PAGE })
      if (!res || !res.ok || !Array.isArray(res.items)) return { state: 'unknown' }
      const hit = res.items.find((d) => d.source_quote_id === quoteId && d.status === 'open')
      if (hit) return { state: 'found', updatedAt: hit.updated_at || null }
      if (page * PAGE >= (res.total || 0) || !res.items.length) return { state: 'none' }
    }
    return { state: 'unknown' }
  } catch {
    return { state: 'unknown' }
  }
}
