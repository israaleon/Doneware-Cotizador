// lib/currency.js — N3-C.3 (ronda Donnie): moneda MXN / USD. Lógica PURA (sin React ni red).
//
// Modelo del formulario: cada concepto tiene DOS casillas independientes.
//   price      = precio en MXN (el campo de siempre; es el precio base de la fila).
//   price_usd  = precio en USD escrito a mano; si la clave no existe, se muestra el sugerido (price ÷ tasa).
// El descuento de monto fijo hace lo mismo con discountValue (MXN) y discountValueUsd.
// Alternar de moneda o cambiar la tasa NUNCA sobrescribe una casilla: no hay conversiones acumuladas ni ediciones perdidas.
// Un valor en USD nunca se convierte de regreso a MXN (decisión pendiente).
//
// MXN conserva el cálculo de siempre (calcTotals). En USD se redondea a centavos, mitad hacia arriba, con aritmética entera.
import { fmt, calcTotals, validateQuote } from './calc'
import { normalizeItem } from './quoteSnapshot'

export const USD_HINT = 'Precio sugerido en dólares, favor de validar el tipo de cambio actual'
export const FX_ERROR = 'Captura un tipo de cambio válido (1 USD = X MXN) para publicar en dólares.'
const DECIMALS_ERROR = 'Usa como máximo 2 decimales.'

export const currencyOf = (rec) => (rec && rec.currency === 'USD' ? 'USD' : 'MXN')

const USD_NUMBER = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// En USD nunca se usa el símbolo «$»: el código de moneda va escrito.
export function formatMoney(n, currency) {
  return currency === 'USD' ? 'USD ' + USD_NUMBER.format(Number(n) || 0) : fmt(n)
}

// Precio base en pesos, escrito con su código (para mostrarlo junto a importes en dólares).
export const formatMxnCode = (n) => 'MXN ' + USD_NUMBER.format(Number(n) || 0)

const RATE_NUMBER = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 6 })
export function formatRate(v) {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? RATE_NUMBER.format(n) : ''
}

// ---------- Aritmética decimal exacta ----------
const ZERO = BigInt(0)
const TWO = BigInt(2)
const divHalfUp = (a, b) => (TWO * a + b) / (TWO * b) // a >= 0, b > 0

// Texto decimal de un número o de lo escrito en un campo; null si no es un número no negativo.
function decimalText(value) {
  if (value === '' || value === null || value === undefined) return null
  let s = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value).trim()
  if (/e/i.test(s)) s = Number.isFinite(Number(s)) ? Number(s).toFixed(10) : ''
  return /^(\d+(\.\d*)?|\.\d+)$/.test(s) ? s : null
}

// Entero escalado a `scale` decimales (mitad hacia arriba), o null.
function scaled(value, scale) {
  const s = decimalText(value)
  if (s === null) return null
  const [int, frac = ''] = s.split('.')
  const kept = (frac + '0'.repeat(scale)).slice(0, scale)
  let out = BigInt((int || '0') + kept)
  if (frac.length > scale && frac.charCodeAt(scale) >= 53) out += BigInt(1)
  return out
}

export function decimalPlaces(value) {
  const s = decimalText(value)
  if (s === null) return 0
  return (s.split('.')[1] || '').replace(/0+$/, '').length
}

const fromCents = (c) => Number(c) / 100
const numberOrNull = (v) => (decimalText(v) === null ? null : Number(v))

// «1 USD = X MXN»: X > 0, hasta 6 enteros y 6 decimales, punto decimal. Vacío o inválido = sin tasa.
export function parseRate(value) {
  const text = String(value ?? '').trim()
  if (!/^\d{1,6}(\.\d{1,6})?$/.test(text) || !(Number(text) > 0)) return { ok: false, text, value: null }
  return { ok: true, text, value: Number(text) }
}

// Precio sugerido en USD = MXN ÷ tasa, a centavos. null si falta el precio MXN o la tasa.
export function suggestUsd(mxn, rate) {
  const r = parseRate(rate)
  const base = scaled(mxn, 6)
  if (!r.ok || base === null) return null
  return fromCents(divHalfUp(base * BigInt(100), scaled(r.text, 6)))
}

// Importe de una línea en USD (cantidad con hasta 3 decimales).
export function usdLineAmount(price, qty) {
  const p = scaled(price, 2)
  const q = scaled(qty, 3)
  if (p === null || q === null) return 0
  return fromCents(divHalfUp(p * q, BigInt(1000)))
}

// Totales en la moneda del documento. MXN: exactamente calcTotals. USD: cada paso redondeado, para que lo visible sume.
export function calcDocumentTotals(items, discountType, discountValue, applyIva, ivaRate, currency) {
  if (currency !== 'USD') return calcTotals(items, discountType, discountValue, applyIva, ivaRate)
  const subtotal = (items || []).reduce((s, i) => s + scaled(usdLineAmount(i.price, i.qty), 2), ZERO)
  let discount = discountType === 'percent'
    ? divHalfUp(subtotal * (scaled(discountValue, 4) ?? ZERO), BigInt(1000000))
    : (scaled(discountValue, 2) ?? ZERO)
  if (discount > subtotal) discount = subtotal
  const base = subtotal - discount
  const iva = applyIva ? divHalfUp(base * (scaled(ivaRate, 4) ?? ZERO), BigInt(1000000)) : ZERO
  return { subtotal: fromCents(subtotal), discount: fromCents(discount), base: fromCents(base), iva: fromCents(iva), total: fromCents(base + iva) }
}

// ---------- Casillas del formulario ----------
export const hasUsdPrice = (item) => !!item && item.price_usd !== undefined && item.price_usd !== null
export const hasUsdDiscount = (draft) => !!draft && draft.discountType === 'amount' && draft.discountValueUsd !== undefined && draft.discountValueUsd !== null

export function countUsdEdits(draft) {
  return (draft.items || []).filter(hasUsdPrice).length + (hasUsdDiscount(draft) ? 1 : 0)
}

// ¿El borrador usa algo de USD? (decide la versión del contenido guardado)
export function usesUsd(draft) {
  if (!draft) return false
  return draft.currency === 'USD' || (draft.items || []).some(hasUsdPrice) || (draft.discountValueUsd !== undefined && draft.discountValueUsd !== null)
}

export function withoutUsdPrice(item) {
  const rest = { ...item }
  delete rest.price_usd
  return rest
}

export function withoutUsdDiscount(draft) {
  const rest = { ...draft }
  delete rest.discountValueUsd
  return rest
}

// Cada tipo de descuento conserva su propio valor: porcentaje y monto fijo en MXN comparten `discountValue` (el del tipo activo) y el
// del tipo inactivo espera en `discountStash`. El monto fijo en USD vive aparte (`discountValueUsd`) y aquí no se toca.
export function switchDiscountType(draft, type) {
  if (type === draft.discountType) return draft
  const stash = { ...(draft.discountStash || {}) }
  if (draft.discountValue !== 0) stash[draft.discountType] = draft.discountValue
  else delete stash[draft.discountType]
  const next = { ...draft, discountType: type, discountValue: Object.hasOwn(stash, type) ? stash[type] : 0 }
  delete stash[type]
  if (Object.keys(stash).length) next.discountStash = stash
  else delete next.discountStash // ir y volver sin capturar nada deja el borrador como estaba
  return next
}

// Menciones a pesos (o un «$» sin moneda) en los textos de un documento en USD. Solo avisa: nunca cambia ni convierte el texto.
const PESO_PATTERNS = [
  /(?<![\p{L}\p{N}])(?:mxn|m\.\s?n\.?|pesos?|moneda\s+nacional|moneda\s+mexicana)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])MN(?![\p{L}\p{N}])/gu,
  /(?<![\p{L}])\$\s?\d(?:[\d.,]*\d)?/gu,
]
export function pesoReferences(...texts) {
  const found = new Map() // en minúsculas → como aparece la primera vez
  for (const text of texts) {
    for (const pattern of PESO_PATTERNS) {
      for (const m of String(text || '').matchAll(pattern)) if (!found.has(m[0].toLowerCase())) found.set(m[0].toLowerCase(), m[0])
    }
  }
  return [...found.values()]
}

// ---------- Contingencia: interruptor en la base para detener NUEVAS publicaciones en USD ----------
export const USD_DISABLED_MESSAGE = 'La publicación en dólares (USD) está deshabilitada temporalmente.'
export const USD_CHECK_ERROR = 'No se pudo comprobar si la publicación en dólares está habilitada. No se publicó nada; intenta de nuevo.'
// rpc: (nombre) => Promise<{ data, error }>. Sin respuesta clara no se publica en USD ('unknown').
export async function checkUsdPublishing(rpc) {
  try {
    const { data, error } = await rpc('quote_usd_publishing_enabled')
    if (error || typeof data !== 'boolean') return 'unknown'
    return data ? 'enabled' : 'disabled'
  } catch {
    return 'unknown'
  }
}

// Del formulario a la moneda del documento: lo que se muestra, se valida y se guarda.
export function toDocumentDraft(draft) {
  const source = draft.items || []
  if (draft.currency !== 'USD') {
    return { currency: 'MXN', rate: null, items: source.map(withoutUsdPrice), discountValue: draft.discountValue, discountFx: null }
  }
  const rate = parseRate(draft.fxRate)
  const items = source.map((item) => {
    const edited = hasUsdPrice(item)
    const suggested = suggestUsd(item.price, rate.text)
    const price = edited ? item.price_usd : (suggested ?? '')
    const qty = item.qty
    return {
      ...withoutUsdPrice(item),
      price,
      subtotal: usdLineAmount(price, qty),
      base_price_mxn: numberOrNull(item.price),
      price_source: edited ? 'edited' : 'converted',
    }
  })
  let discountValue = draft.discountValue
  let discountFx = null
  if (draft.discountType === 'amount') {
    const edited = hasUsdDiscount(draft)
    // Sin descuento en MXN (vacío) el sugerido es 0: no hay nada que descontar.
    const mxn = draft.discountValue === '' ? 0 : draft.discountValue
    discountValue = edited ? draft.discountValueUsd : (suggestUsd(mxn, rate.text) ?? '')
    discountFx = { base_mxn: numberOrNull(draft.discountValue), source: edited ? 'edited' : 'converted' }
  }
  return { currency: 'USD', rate: rate.ok ? rate.value : null, items, discountValue, discountFx }
}

// De una fila publicada a las casillas del formulario. Un precio publicado nunca se altera al abrirlo: si no coincide con el
// sugerido (aunque figure como convertido), se conserva como precio USD escrito.
export function formStateFromRow(row) {
  if (currencyOf(row) !== 'USD') {
    return { currency: 'MXN', fxRate: '', items: (row.items || []).map(normalizeItem), discountValue: row.discount_value }
  }
  const fxRate = row.fx_usd_mxn === null || row.fx_usd_mxn === undefined ? '' : String(Number(row.fx_usd_mxn))
  const items = (row.items || []).map((raw) => {
    const base = raw.base_price_mxn ?? ''
    const item = normalizeItem({ ...raw, price: base })
    const published = Number(raw.price)
    if (raw.price_source === 'edited' || suggestUsd(base, fxRate) !== published) item.price_usd = published
    return item
  })
  const out = { currency: 'USD', fxRate, items, discountValue: row.discount_value }
  if (row.discount_type === 'amount') {
    const base = row.discount_fx?.base_mxn ?? ''
    out.discountValue = base
    const published = Number(row.discount_value) || 0
    if (row.discount_fx?.source !== 'converted' || suggestUsd(base === '' ? 0 : base, fxRate) !== published) out.discountValueUsd = published
  }
  return out
}

// MXN: la validación de siempre. USD: la misma sobre los valores en dólares, más la tasa y los 2 decimales.
export function validateDraft(draft) {
  if (draft.currency !== 'USD') {
    return validateQuote({ ...draft, items: (draft.items || []).map(withoutUsdPrice) })
  }
  const doc = toDocumentDraft(draft)
  const { errors } = validateQuote({ ...draft, items: doc.items, discountValue: doc.discountValue })
  const rateOk = parseRate(draft.fxRate).ok
  doc.items.forEach((it, idx) => {
    const edited = it.price_source === 'edited'
    const ie = { ...(errors.itemErrors[idx] || {}) }
    if (!rateOk && !edited) {
      // Con precio en MXN el motivo es la tasa, no la fila. Sin precio en MXN la fila también está incompleta: se avisa ya, no después de capturar la tasa.
      const mxn = draft.items[idx]?.price
      if (mxn !== '' && mxn !== null && mxn !== undefined && Number(mxn) >= 0) delete ie.price
      else ie.price = 'Falta el precio: captura el tipo de cambio y escribe el precio.'
    }
    else if (edited && !ie.price && decimalPlaces(it.price) > 2) ie.price = DECIMALS_ERROR
    if (Object.keys(ie).length) errors.itemErrors[idx] = ie
    else delete errors.itemErrors[idx]
  })
  if (draft.items.length) {
    if (Object.keys(errors.itemErrors).length) errors.items = 'Revisa los productos marcados en rojo.'
    else delete errors.items
  }
  if (hasUsdDiscount(draft) && !errors.discount && decimalPlaces(draft.discountValueUsd) > 2) errors.discount = DECIMALS_ERROR
  if (!rateOk) errors.fx = FX_ERROR
  const hasErrors = !!(errors.name || errors.phone || errors.email || errors.items || errors.discount || errors.fx || Object.keys(errors.itemErrors).length)
  return { errors, hasErrors }
}

// Columnas de moneda que se envían a `quotes`. MXN no envía ninguna (la fila queda igual que siempre), salvo para devolver a MXN
// una fila que hoy es USD.
export function currencyColumns(doc, row) {
  if (doc.currency === 'USD') return { currency: 'USD', fx_usd_mxn: doc.rate, discount_fx: doc.discountFx }
  if (row && row.currency === 'USD') return { currency: 'MXN', fx_usd_mxn: null, discount_fx: null }
  return {}
}
