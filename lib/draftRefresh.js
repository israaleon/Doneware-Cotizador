// lib/draftRefresh.js — N3-I: al REABRIR un borrador, los datos que vienen del Catálogo se ponen al día por identificador (catalog_item_id).
// Solo cambia el formulario: no escribe en la base, no toca cotizaciones ni revisiones publicadas. La cantidad y lo capturado en la cotización se conservan.
//
// Cada concepto de catálogo guarda lo que el Catálogo decía al copiarlo o al último reingreso (catalog_price, catalog_name). Así se distingue:
//   · precio o título iguales a esa referencia → vienen del Catálogo y se actualizan;
//   · distintos → la persona los escribió a mano y se conservan.
// Un borrador guardado antes de existir esa referencia no permite saberlo: si el precio o el título difieren, se conservan y se avisa.
import { catalogItemToLine, withRecalculatedSubtotal } from './quoteSnapshot'
import { hasUsdPrice } from './currency'

const hasRef = (v) => v !== undefined && v !== null
const samePrice = (a, b) => a !== '' && a !== null && a !== undefined && Number(a) === Number(b)

export const catalogIdsOf = (items) => [...new Set((items || []).map((it) => it && it.catalog_item_id).filter(Boolean))]

// rows = filas actuales de catalog_items (activas o no) o null si la consulta falló.
export async function loadCatalogRows(client, ids, ms = 10000) {
  let timer
  try {
    const query = client.from('catalog_items').select('*').in('id', ids)
    const limit = new Promise((resolve) => { timer = setTimeout(() => resolve({ error: { message: 'timeout' } }), ms) })
    const res = await Promise.race([query, limit])
    return !res || res.error || !Array.isArray(res.data) ? null : res.data
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// ¿El precio que se VE en este concepto es uno escrito por la persona? (respecto de la referencia del Catálogo)
export const priceIsOwn = (item, currency) => (currency === 'USD' && hasUsdPrice(item)) || (hasRef(item.catalog_price) && !samePrice(item.price, item.catalog_price))

function refreshLine(line, row, currency) {
  const fresh = catalogItemToLine(row, 1, row.price)
  const legacy = !hasRef(line.catalog_price)
  const baseOwn = legacy ? !samePrice(line.price, fresh.price) : !samePrice(line.price, line.catalog_price) // precio en MXN escrito a mano
  const shownOwn = baseOwn || (currency === 'USD' && hasUsdPrice(line))
  const priceMoved = legacy ? !samePrice(line.price, fresh.price) : Number(line.catalog_price) !== fresh.price
  const titleRef = hasRef(line.catalog_name) ? line.catalog_name : fresh.name
  const titleOwn = line.name !== titleRef

  const next = { ...line }
  delete next.description
  delete next.image_path
  Object.assign(next, fresh, {
    source: line.source,
    name: titleOwn ? line.name : fresh.name,
    qty: line.qty,
    price: baseOwn ? line.price : fresh.price,
  })
  return {
    item: withRecalculatedSubtotal(next),
    priceUpdated: !shownOwn && !samePrice(line.price, fresh.price),
    priceKept: shownOwn && priceMoved ? (legacy ? 'legacy' : 'manual') : null,
    titleKept: titleOwn && (!hasRef(line.catalog_name) || line.catalog_name !== fresh.name),
  }
}

// → { items, sync: { byId: { [catalog_item_id]: { service, unavailable?, priceUpdated?, priceKept?, titleKept? } } } }
export function refreshDraftItems(items, rows, currency) {
  const byRow = new Map((rows || []).map((r) => [r.id, r]))
  const byId = {}
  const out = (items || []).map((line) => {
    const id = line.catalog_item_id
    if (!id) return line
    const row = byRow.get(id)
    const entry = byId[id] || (byId[id] = { service: (row ? row.type : line.item_type) === 'servicio' })
    const unavailable = rows === null ? 'failed' : !row ? 'missing' : row.active === false ? 'inactive' : null
    if (unavailable) { entry.unavailable = unavailable; return line } // la línea se conserva tal como estaba en el borrador
    const r = refreshLine(line, row, currency)
    if (r.priceUpdated) entry.priceUpdated = true
    if (r.priceKept) entry.priceKept = r.priceKept
    if (r.titleKept) entry.titleKept = true
    return r.item
  })
  return { items: out, sync: { byId } }
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`

const UNAVAILABLE = {
  inactive: (what) => `Este ${what} está inactivo en el Catálogo. Se conservó como estaba en el borrador; revísalo antes de publicar.`,
  missing: (what) => `Este ${what} ya no existe en el Catálogo. Se conservó como estaba en el borrador; revísalo antes de publicar.`,
  failed: () => 'No se pudo consultar el Catálogo. Se muestra lo guardado en el borrador; revísalo antes de publicar.',
}

// ¿Este concepto está mostrando un precio que se actualizó desde el Catálogo al reabrir? Deja de ser cierto si la persona escribe otro precio.
export function linePriceUpdated(item, sync, currency) {
  const e = sync && item.catalog_item_id ? sync.byId[item.catalog_item_id] : null
  return !!(e && !e.unavailable && e.priceUpdated && !priceIsOwn(item, currency))
}
export const updatedPriceIndexes = (items, sync, currency) => (items || []).map((it, i) => (linePriceUpdated(it, sync, currency) ? i : -1)).filter((i) => i >= 0)

// Avisos de UNA línea. Se recalculan en cada render: si la persona cambia el precio al del Catálogo, el aviso desaparece.
export function lineSyncNotes(item, sync, currency) {
  const e = sync && item.catalog_item_id ? sync.byId[item.catalog_item_id] : null
  if (!e) return []
  if (e.unavailable) return [UNAVAILABLE[e.unavailable](e.service ? 'servicio' : 'producto')]
  const notes = []
  if (e.priceKept && priceIsOwn(item, currency)) {
    notes.push(e.priceKept === 'legacy'
      ? 'Su precio es distinto al del Catálogo y este borrador no registra si se escribió a mano. Se conservó; revísalo.'
      : 'El precio de Catálogo cambió. Se conservó el precio que escribiste.')
  }
  if (e.titleKept && item.name !== item.catalog_name) notes.push('Se conservó el título de este borrador, distinto al del Catálogo.')
  return notes
}

// Aviso general del borrador reabierto. Nunca incluye precios anteriores ni comparaciones. Si hay precios actualizados a la vista, ese aviso es el primero.
export function draftSyncMessages(items, sync, currency) {
  if (!sync) return []
  const lines = (items || []).filter((it) => it.catalog_item_id && sync.byId[it.catalog_item_id])
  const entry = (it) => sync.byId[it.catalog_item_id]
  if (lines.some((it) => entry(it).unavailable === 'failed')) {
    return ['No se pudo consultar el Catálogo: se muestra lo guardado en el borrador. Revisa antes de publicar; vuelve a abrirlo para intentarlo de nuevo.']
  }
  const out = []
  const updated = [...new Set(lines.filter((it) => linePriceUpdated(it, sync, currency)).map((it) => it.catalog_item_id))]
  if (updated.length) {
    const services = updated.filter((id) => sync.byId[id].service).length
    const noun = services === 0 ? ['producto', 'productos'] : services === updated.length ? ['servicio', 'servicios'] : ['concepto', 'conceptos']
    out.push(`${updated.length === 1 ? 'Se actualizó el precio de' : 'Se actualizaron los precios de'} ${count(updated.length, ...noun)} del catálogo. Revisa el total antes de publicar.`)
  }
  const kept = lines.filter((it) => entry(it).priceKept && priceIsOwn(it, currency)).length
  if (kept) out.push(`${count(kept, 'concepto conserva un precio distinto', 'conceptos conservan un precio distinto')} al del Catálogo. El motivo está en ${kept === 1 ? 'su línea' : 'cada línea'}.`)
  const gone = lines.filter((it) => entry(it).unavailable).length
  if (gone) out.push(`${count(gone, 'concepto no se pudo actualizar', 'conceptos no se pudieron actualizar')} desde el Catálogo. El motivo está en ${gone === 1 ? 'su línea' : 'cada línea'}.`)
  return out
}
