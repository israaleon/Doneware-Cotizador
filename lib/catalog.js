// lib/catalog.js
// Búsqueda, filtros, favoritos y "más usados" del catálogo — separado de la UI
// para que Fase 5 (selector dentro de Nueva Cotización) reutilice exactamente
// esta misma lógica sin duplicarla.
import { supabase } from './supabaseClient'
import { matchesText, DESC_MAX } from './catalogView'

export const norm = (s) => String(s || '').toLowerCase().trim()

// ---------- Filtros estructurados (sí van al servidor) ----------
// status: 'active' | 'inactive' | 'all' (default 'active')
export async function fetchCatalogItems({ type, category, tags, status = 'active' } = {}) {
  let q = supabase.from('catalog_items').select('*')
  if (status === 'active') q = q.eq('active', true)
  else if (status === 'inactive') q = q.eq('active', false)
  // status === 'all' -> sin filtro de estado
  if (type) q = q.eq('type', type)
  if (category) q = q.eq('category', category)
  if (tags && tags.length) q = q.overlaps('tags', tags) // coincidencia exacta de al menos un tag
  const { data, error } = await q.order('name')
  return { data: data || [], error }
}

// ---------- Texto libre (NO es un filtro de Supabase — se evalúa aquí, sobre
// el resultado que ya trajeron los filtros estructurados de arriba). Revisa
// nombre (título), descripción, SKU, categoría, tags y TODO specs (vía JSON.stringify, sin depender
// de conocer sus claves) — así "Dahua" encuentra un item aunque solo exista
// dentro de specs.marca, y una palabra de la descripción también lo encuentra.
// N3-I: la regla vive en lib/catalogView.js (matchesText) y la comparten Catálogo y Cotizador. ----------
export function searchInItems(items, text) {
  if (!norm(text)) return items
  return items.filter((it) => matchesText(it, text))
}

export function distinctCategories(items) {
  return [...new Set(items.map((it) => it.category).filter(Boolean))].sort()
}

export function distinctTags(items) {
  return [...new Set(items.flatMap((it) => it.tags || []))].sort()
}

// ---------- Favoritos (por usuario) ----------
export async function getFavoriteIds(userId) {
  if (!userId) return new Set()
  const { data } = await supabase.from('catalog_favorites').select('catalog_item_id').eq('user_id', userId)
  return new Set((data || []).map((r) => r.catalog_item_id))
}

export async function setFavorite(userId, catalogItemId, isFavorite) {
  if (isFavorite) {
    return supabase.from('catalog_favorites').insert({ user_id: userId, catalog_item_id: catalogItemId })
  }
  return supabase.from('catalog_favorites').delete().eq('user_id', userId).eq('catalog_item_id', catalogItemId)
}

// ---------- Más usados / recientes ----------
// Se calcula siempre desde `quotes` — nunca se guarda un contador en catalog_items.
// Solo se cuentan cotizaciones (no sus recibos, que son una copia del mismo
// concepto y duplicarían el conteo).
//
// Prioriza `catalog_item_id` en cada concepto de la cotización cuando exista
// (lo agregará Fase 5 al snapshot); hoy ninguna cotización lo tiene, así que
// el fallback real es por nombre normalizado. Esto es aproximado para datos
// legacy: si un producto se renombra en el catálogo, deja de emparejar con
// cotizaciones anteriores a ese cambio.
export async function fetchUsageCounts() {
  const { data } = await supabase.from('quotes').select('items').eq('status', 'cotizacion')
  const byId = new Map()
  const byName = new Map()
  ;(data || []).forEach((q) => {
    ;(q.items || []).forEach((it) => {
      const qty = Number(it.qty) || 1
      if (it.catalog_item_id) byId.set(it.catalog_item_id, (byId.get(it.catalog_item_id) || 0) + qty)
      else if (it.name) {
        const key = norm(it.name)
        byName.set(key, (byName.get(key) || 0) + qty)
      }
    })
  })
  return { byId, byName }
}

export function usageCountFor(item, { byId, byName }) {
  return byId.get(item.id) || byName.get(norm(item.name)) || 0
}

export function sortByUsage(items, usage) {
  return [...items].sort((a, b) => usageCountFor(b, usage) - usageCountFor(a, usage))
}

// ---------- N3-I: lista completa, guardado y estado del Catálogo ----------
// Todo-o-nada: o llega la lista completa o se devuelve el error (nunca una lista vacía por un fallo). El PostgREST de Supabase corta a 1000 filas: `total` es el real.
export const CATALOG_LOAD_ERROR_MESSAGE = 'No se pudo cargar el catálogo. No se hizo ningún cambio: revisa tu conexión y pulsa «Reintentar».'
export async function loadCatalogList(client = supabase) {
  try {
    const { data, error, count } = await client.from('catalog_items').select('*', { count: 'exact' }).order('name').range(0, 999)
    if (error || !Array.isArray(data)) return { ok: false, error: error || new Error('respuesta vacía') }
    return { ok: true, items: data, total: typeof count === 'number' ? count : data.length }
  } catch (error) {
    return { ok: false, error }
  }
}

// Traduce el error de un guardado a un mensaje claro (y, si aplica, al campo que lo causó). Nunca se calla un fallo.
export function explainSaveError(error) {
  const code = String((error && error.code) || '')
  const msg = String((error && error.message) || '')
  if (code === '23505' || /catalog_sku_unique/.test(msg)) return { field: 'sku', message: 'Ya existe otro producto con ese SKU. Usa uno distinto o déjalo vacío.' }
  if (/catalog_description_len_check/.test(msg)) return { field: 'description', message: `La descripción puede tener hasta ${DESC_MAX} caracteres.` }
  if (/catalog_image_path_check/.test(msg)) return { field: 'image', message: 'No se pudo guardar la imagen. Vuelve a elegirla.' }
  if (/catalog_type_check/.test(msg)) return { field: 'type', message: 'Elige si es Producto o Servicio.' }
  if (code === '23502') return { field: null, message: 'Falta un dato obligatorio. Revisa el formulario.' }
  if (code === 'PGRST116') return { field: null, message: 'No se encontró este producto: pudo eliminarse desde otro lugar. Cierra el formulario y actualiza la lista.' }
  if (code === 'PGRST204' || code === '42703') return { field: null, message: 'La base todavía no admite uno de los campos que intentas guardar (descripción o imagen). No se hizo ningún cambio.' }
  if (code === '28000' || code === '42501' || /^PGRST30[123]$/.test(code) || /jwt|expired/i.test(msg)) return { field: null, message: 'Tu sesión caducó. Inicia sesión de nuevo y vuelve a intentarlo. No se hizo ningún cambio.' }
  return { field: null, message: 'No se pudo guardar. No se hizo ningún cambio: revisa tu conexión e inténtalo de nuevo.' }
}

// Alta (id null) o edición. Devuelve { ok, item } o { ok:false, field, message }. La fila guardada se pide de vuelta (.select().single()) para
// confirmar que SÍ se guardó: un UPDATE que no toca ninguna fila ya no pasa por éxito.
export async function saveCatalogItem(id, record, client = supabase) {
  try {
    const q = id ? client.from('catalog_items').update(record).eq('id', id) : client.from('catalog_items').insert(record)
    const { data, error } = await q.select().single()
    if (error || !data) return { ok: false, ...explainSaveError(error || { code: 'PGRST116' }) }
    return { ok: true, item: data }
  } catch (error) {
    return { ok: false, ...explainSaveError(error) }
  }
}

export async function setCatalogActive(id, active, client = supabase) {
  try {
    const { data, error } = await client.from('catalog_items').update({ active }).eq('id', id).select().single()
    if (error || !data) return { ok: false, ...explainSaveError(error || { code: 'PGRST116' }) }
    return { ok: true, item: data }
  } catch (error) {
    return { ok: false, ...explainSaveError(error) }
  }
}
