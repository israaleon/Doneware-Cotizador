// lib/catalogView.js — N3-I (ronda Donnie): lógica PURA de la pantalla «Catálogo y precios» (sin React, sin red, sin datos).
// Aquí viven: filtros (los de siempre), conteos veraces para los chips, orden (nombre ascendente por defecto; «Más usados primero» opcional),
// y la validación / normalización del formulario de alta y edición (título, descripción, tipo, unidad, precio, SKU, categoría, tags y ficha técnica).
// No contiene reglas nuevas de negocio: el catálogo sigue copiándose a las cotizaciones por lib/quoteSnapshot.js (catalogItemToLine).

export const TITLE_MAX = 120 // en pantalla, al capturar o CAMBIAR el título; un título existente más largo no se recorta ni impide editar otros campos
export const DESC_MAX = 750 // también lo exige la base (catalog_description_len_check)
export const SKU_MAX = 60
export const CATEGORY_MAX = 60
export const PRICE_MAX = 999999999.99
export const UNITS = ['pieza', 'servicio', 'mes', 'hora', 'metro', 'kilogramo']

export const STATUS_FILTERS = [
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'Inactivos' },
  { value: 'all', label: 'Todos' },
]
export const DEFAULT_STATUS = 'active' // igual que antes de N3-I
export const TYPE_FILTERS = [
  { value: 'all', label: 'Todos' },
  { value: 'producto', label: 'Producto' },
  { value: 'servicio', label: 'Servicio' },
]
export const DEFAULT_TYPE = 'all'
export const TYPE_LABEL = { producto: 'Producto', servicio: 'Servicio' }

export const norm = (s) => String(s == null ? '' : s).toLowerCase().trim()
export const charCount = (s) => Array.from(String(s == null ? '' : s)).length

// ---------- Texto libre ----------
// Búsqueda tolerante: lo que se escribe y los campos que se buscan pasan por la MISMA normalización (fold): sin distinguir mayúsculas ni tildes (ñ→n, ü→u),
// con comas y puntos tratados como espacios y espacios múltiples reducidos. Así «camara» encuentra «Cámara» y una frase con comas o puntos se encuentra al escribirla sin ellos.
// El texto original de los resultados NO se modifica (solo se compara la versión normalizada). Los guiones y demás signos se conservan (SKU como «CAM-4MP»).
export const fold = (s) => String(s == null ? '' : s).normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[.,]+/g, ' ').replace(/\s+/g, ' ').trim()

// Nombre (título), descripción, SKU, categoría, tags y TODA la ficha técnica (JSON), igual que el buscador del Cotizador (lib/catalog.js usa esta misma función).
// La versión normalizada de cada producto se calcula una vez por objeto y se reutiliza mientras no cambie el producto.
const haystackCache = new WeakMap()
export function searchHaystack(it) {
  const hit = haystackCache.get(it)
  if (hit !== undefined) return hit
  const h = fold([it.name, it.sku, it.category, it.description, ...(it.tags || []), JSON.stringify(it.specs || {})].filter(Boolean).join(' '))
  haystackCache.set(it, h)
  return h
}
export const matchesText = (it, text) => { const t = fold(text); return !t || searchHaystack(it).includes(t) }

// ---------- Filtros ----------
// status: 'active' | 'inactive' | 'all' · type: 'all' | 'producto' | 'servicio' · category: '' = todas · tags: [] = sin filtro; con varios, basta UNO (igual que antes: overlaps)
export function filterCatalog({ items, text = '', status = DEFAULT_STATUS, type = DEFAULT_TYPE, category = '', tags = [], onlyFavorites = false, favoriteIds = new Set() }) {
  return (items || []).filter((it) => {
    if (status === 'active' && !it.active) return false
    if (status === 'inactive' && it.active) return false
    if (type !== 'all' && it.type !== type) return false
    if (category && it.category !== category) return false
    if (tags.length && !(it.tags || []).some((t) => tags.includes(t))) return false
    if (onlyFavorites && !favoriteIds.has(it.id)) return false
    return matchesText(it, text)
  })
}
// Conteos de cada grupo de chips: consideran todos los demás filtros menos el propio, para que cada número diga cuántos habría al elegir ese chip.
export function statusCounts(f) {
  const out = {}
  STATUS_FILTERS.forEach(({ value }) => { out[value] = filterCatalog({ ...f, status: value }).length })
  return out
}
export function typeCounts(f) {
  const out = {}
  TYPE_FILTERS.forEach(({ value }) => { out[value] = filterCatalog({ ...f, type: value }).length })
  return out
}
export const favoriteCount = (f) => filterCatalog({ ...f, onlyFavorites: true }).length

export const distinctCategories = (items) => [...new Set((items || []).map((it) => it.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }))
export const distinctTags = (items) => [...new Set((items || []).flatMap((it) => it.tags || []))].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }))

// ---------- Orden ----------
// Por defecto, título ascendente (sin distinguir mayúsculas ni acentos; los números se ordenan como números). «Más usados primero» ordena por uso y desempata por título.
const byTitle = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es', { sensitivity: 'base', numeric: true }) || String(a.id).localeCompare(String(b.id))
export function sortCatalog(list, { mostUsed = false, usageOf = () => 0 } = {}) {
  const out = [...list]
  if (!mostUsed) return out.sort(byTitle)
  return out.sort((a, b) => (usageOf(b) - usageOf(a)) || byTitle(a, b))
}

// ---------- Formulario ----------
const priceText = (p) => (p === null || p === undefined ? '' : String(p))
export function specsToRows(specs) {
  const entries = Object.entries(specs || {})
  return entries.length ? entries.map(([k, v]) => [k, v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v))]) : [['', '']]
}

// Valores iniciales del formulario: un producto existente (edición) o vacío (alta). Nada se recorta ni se normaliza aquí.
export function formFromItem(it) {
  if (!it) return { imagePath: '', name: '', description: '', type: '', unit: 'pieza', price: '', sku: '', category: '', tagsText: '', specs: [['', '']] }
  return {
    imagePath: it.image_path || '',
    name: it.name == null ? '' : String(it.name), description: it.description == null ? '' : String(it.description), type: it.type || '', unit: it.unit || 'pieza',
    price: priceText(it.price), sku: it.sku || '', category: it.category || '', tagsText: (it.tags || []).join(', '), specs: specsToRows(it.specs),
  }
}
export const parseTags = (text) => [...new Set(String(text || '').split(',').map((t) => t.trim()).filter(Boolean))]

// Unidades ofrecidas en el selector: las actuales y, si un producto antiguo trae otra, esa también (no se pierde su valor).
export const unitOptions = (current) => (current && !UNITS.includes(current) ? [...UNITS, current] : UNITS)

// original: el producto tal como está guardado (null = alta). others: los demás productos (para avisar de un SKU repetido antes de guardar).
export function validateForm(values, { original = null, others = [] } = {}) {
  const errors = {}
  const isNew = !original
  const name = String(values.name == null ? '' : values.name)
  const titleChanged = isNew || name !== String(original.name == null ? '' : original.name)
  if (!name.trim()) errors.name = 'Escribe el título del producto o servicio.'
  else if (titleChanged && charCount(name.trim()) > TITLE_MAX) errors.name = `El título puede tener hasta ${TITLE_MAX} caracteres (ahora tiene ${charCount(name.trim())}). Acórtalo para guardarlo.`

  const desc = String(values.description == null ? '' : values.description).trim()
  if (charCount(desc) > DESC_MAX) errors.description = `La descripción puede tener hasta ${DESC_MAX} caracteres (ahora tiene ${charCount(desc)}).`

  // Un producto antiguo sin clasificar puede seguir sin clasificar; en un alta, o si ya tenía tipo, hay que elegir uno.
  if (!values.type && (isNew || original.type)) errors.type = 'Elige si es Producto o Servicio.'
  else if (values.type && !TYPE_LABEL[values.type]) errors.type = 'Elige si es Producto o Servicio.'

  const price = String(values.price == null ? '' : values.price).trim()
  if (price === '') errors.price = 'Escribe el precio. Usa 0 si todavía no lo defines.'
  else if (!/^\d+(\.\d+)?$/.test(price) || !Number.isFinite(Number(price))) errors.price = 'El precio debe ser un número igual o mayor que 0.'
  else if (Number(price) > PRICE_MAX) errors.price = 'El precio es demasiado grande.'
  else if (/\.\d{3,}/.test(price)) errors.price = 'El precio admite hasta 2 decimales.'

  const sku = String(values.sku == null ? '' : values.sku).trim()
  if (charCount(sku) > SKU_MAX) errors.sku = `El SKU puede tener hasta ${SKU_MAX} caracteres.`
  else if (sku) {
    const twin = (others || []).find((o) => o && o.sku === sku)
    if (twin) errors.sku = `Ya existe otro producto con ese SKU («${twin.name}»). Usa uno distinto o déjalo vacío.`
  }
  if (charCount(String(values.category || '').trim()) > CATEGORY_MAX) errors.category = `La categoría puede tener hasta ${CATEGORY_MAX} caracteres.`

  const seen = new Set()
  for (const [k, v] of values.specs || []) {
    const key = String(k || '').trim(), val = String(v == null ? '' : v).trim()
    if (!key && !val) continue
    if (!key) { errors.specs = 'Hay un valor de la ficha técnica sin nombre de campo. Escribe el nombre o quita la fila.'; break }
    if (seen.has(key)) { errors.specs = `El campo «${key}» de la ficha técnica está repetido.`; break }
    seen.add(key)
  }
  return { ok: Object.keys(errors).length === 0, errors }
}

// Fila lista para guardar. Un título existente que no cambió se envía TAL CUAL (sin recortar). `description` solo viaja si hay texto o si el producto ya la traía
// (así la pantalla sigue funcionando en una base que aún no tiene la columna).
export function buildRecord(values, original = null) {
  const name = String(values.name == null ? '' : values.name)
  const unchanged = original && name === String(original.name == null ? '' : original.name)
  const desc = String(values.description == null ? '' : values.description).trim()
  const specs = {}
  const origSpecs = (original && original.specs) || {}
  for (const [k, v] of values.specs || []) {
    const key = String(k || '').trim()
    if (!key) continue
    const val = String(v == null ? '' : v)
    // Un valor que no se tocó conserva su tipo original (número, texto…); solo lo escrito se guarda como texto.
    specs[key] = Object.prototype.hasOwnProperty.call(origSpecs, key) && specsToRows({ [key]: origSpecs[key] })[0][1] === val ? origSpecs[key] : val
  }
  const rec = {
    name: unchanged ? original.name : name.trim(),
    type: values.type || null,
    unit: values.unit || 'pieza',
    price: Number(String(values.price).trim()),
    sku: String(values.sku || '').trim() || null,
    category: String(values.category || '').trim() || null,
    tags: parseTags(values.tagsText),
    specs,
  }
  if (desc || (original && Object.prototype.hasOwnProperty.call(original, 'description'))) rec.description = desc || null
  // `image_path` sigue la misma regla: solo viaja si hay imagen o si el producto ya traía la columna (quitarla la deja en null).
  if (values.imagePath || (original && Object.prototype.hasOwnProperty.call(original, 'image_path'))) rec.image_path = values.imagePath || null
  return rec
}

// ¿Cambió algo respecto a lo guardado? (compara lo que realmente se guardaría)
export function isDirty(values, original = null) {
  const a = buildRecord(values, original)
  const b = buildRecord(formFromItem(original), original)
  if (!original) return JSON.stringify(a) !== JSON.stringify(buildRecord(formFromItem(null), null)) || !!String(values.name || '').trim()
  return JSON.stringify(a) !== JSON.stringify(b)
}
