// lib/quoteSnapshot.js
// Snapshots de Fase 5: arman la "fotografía" congelada de cliente, empresa y
// cada concepto de una cotización en el momento de guardarla, para que más
// adelante (Fase 6) el documento se pueda reconstruir sin depender de datos
// que después cambien en Clientes, Catálogo o Configuración. Separado de la
// UI para que Fase 6 reutilice exactamente esta misma forma sin duplicarla.
// Solo aplica al camino nuevo de Fase 5 — nunca al de una cotización
// contratada, que sigue su propio camino legacy sin snapshots.

import { normalizeKind, normalizeRfc } from './fiscalData'
import { isImagePath } from './imageRules'

export function computeRequiresServiceSuggestion(quoteType, items) {
  if (quoteType === 'instalacion' || quoteType === 'servicio') return true
  if (quoteType === 'venta') return (items || []).some((it) => it.item_type === 'servicio')
  return false
}

// ---------- Items ----------
// Copia completa del concepto de catálogo al agregarlo: desde ese momento la
// línea queda desacoplada — editar la línea nunca reescribe catalog_items, y
// cambiar después el catálogo nunca altera una línea ya agregada.
// N3-I: la descripción del catálogo (opcional) se copia al concepto como texto de SOLO LECTURA para quien cotiza. Es interna: no se imprime en el PDF, la página
// pública, el resumen ni el recibo. La clave `description` solo existe si hay texto (los conceptos sin descripción conservan exactamente la forma de siempre).
export const lineDescription = (raw) => (raw && typeof raw.description === 'string' && raw.description.trim() !== '' ? { description: raw.description.trim() } : {})

// Imagen opcional del catálogo: el concepto guarda la ruta privada del archivo que tenía el producto AL AGREGARLO. El archivo es inmutable, así que reemplazar o quitar la
// imagen en el catálogo no cambia borradores, cotizaciones publicadas ni sus PDF. La clave solo existe si hay imagen.
export const lineImage = (raw) => (raw && isImagePath(raw.image_path) ? { image_path: raw.image_path } : {})

// Referencia interna: lo que el Catálogo decía (precio en MXN y título) cuando se copió o se puso al día el concepto. Con ella, al reabrir un borrador
// se sabe si la persona los escribió a mano (lib/draftRefresh.js). No se imprime ni llega a la página pública; los conceptos manuales no la llevan.
const catalogRef = (raw) => ({
  ...(raw.catalog_price !== undefined && raw.catalog_price !== null ? { catalog_price: raw.catalog_price } : {}),
  ...(typeof raw.catalog_name === 'string' ? { catalog_name: raw.catalog_name } : {}),
})

export function catalogItemToLine(catalogItem, qty, price) {
  const q = Number(qty) || 1
  const p = price === '' || price == null ? Number(catalogItem.price) || 0 : Number(price) || 0
  return {
    source: 'catalog',
    catalog_item_id: catalogItem.id,
    item_type: catalogItem.type || null,
    name: catalogItem.name,
    ...lineDescription(catalogItem),
    ...lineImage(catalogItem),
    sku: catalogItem.sku || null,
    category: catalogItem.category || null,
    tags: catalogItem.tags || [],
    specs: catalogItem.specs || {},
    unit: catalogItem.unit || '',
    qty: q,
    price: p,
    subtotal: q * p,
    catalog_price: Number(catalogItem.price) || 0,
    catalog_name: catalogItem.name,
  }
}

export function manualLine() {
  return {
    source: 'manual', catalog_item_id: null, item_type: null,
    name: '', sku: null, category: null, tags: [], specs: {},
    unit: '', qty: 1, price: '', subtotal: 0,
  }
}

// El subtotal de una línea nunca se confía tal cual venía en memoria o en un
// registro existente — siempre se recalcula desde qty/price actuales.
export function withRecalculatedSubtotal(item) {
  const qty = Number(item.qty) || 0
  const price = Number(item.price) || 0
  return { ...item, subtotal: qty * price }
}

// Normaliza un item de un registro existente (nuevo de Fase 5 o legacy) a la
// forma completa de arriba. Nunca inventa catalog_item_id/sku/category/tags/
// specs si el dato no los traía ya — quedan en null/[]/{}.
export function normalizeItem(raw) {
  const item = withRecalculatedSubtotal({
    source: raw.source || 'manual',
    catalog_item_id: raw.catalog_item_id ?? null,
    item_type: raw.item_type ?? null,
    name: raw.name || '',
    ...lineDescription(raw),
    ...lineImage(raw),
    ...catalogRef(raw),
    sku: raw.sku ?? null,
    category: raw.category ?? null,
    tags: raw.tags || [],
    specs: raw.specs || {},
    unit: raw.unit || '',
    qty: raw.qty,
    price: raw.price,
  })
  // N3-C.3: el precio en USD escrito a mano (casilla del formulario y de los borradores) se conserva solo si existe.
  if (raw.price_usd !== undefined && raw.price_usd !== null) item.price_usd = raw.price_usd
  return item
}

// ---------- Client snapshot ----------
// client: fila completa de `clients`, o null si es un cliente nuevo sin ficha.
// draftClient: { name, phone, email, address } tal como quedó en el formulario.
// selectedAddress/selectedContact: fila completa de client_addresses/
// client_contacts realmente elegida, o null.
// serviceAddress: { origin, addressId, address } ya resuelto, o null si la
// cotización no requiere servicio.
// Datos fiscales: si el formulario los trae (rfc, razon_social, regimen_fiscal o kind definidos en draftClient), lo capturado en la cotización manda — también si
// se dejó vacío a propósito; un borrador anterior a la captura fiscal no los trae y entonces se usa la fila del cliente, como siempre.
const hasFiscalDraft = (d) => !!d && ['kind', 'razon_social', 'rfc', 'regimen_fiscal'].some((k) => d[k] !== undefined)
export function buildClientSnapshot({ client, draftClient, selectedAddress, selectedContact, serviceAddress }) {
  const fiscal = hasFiscalDraft(draftClient)
  const pick = (k, norm = (v) => v) => (fiscal ? (norm(draftClient[k]) || null) : (client?.[k] ?? null))
  const kind = fiscal ? (normalizeKind(draftClient.kind) || null) : (client?.kind ?? null)
  return {
    client_id: client?.id ?? null,
    kind,
    name: draftClient.name || '',
    razon_social: pick('razon_social', (v) => String(v ?? '').trim()),
    nombre_comercial: client?.nombre_comercial ?? null,
    rfc: pick('rfc', normalizeRfc),
    regimen_fiscal: pick('regimen_fiscal', (v) => String(v ?? '').trim()),
    cp_fiscal: client?.cp_fiscal ?? null,
    notes: client?.notes ?? null,
    tags: client?.tags || [],
    selected_address: selectedAddress
      ? { id: selectedAddress.id, label: selectedAddress.label || null, address: selectedAddress.address }
      : (draftClient.address ? { id: null, label: null, address: draftClient.address } : null),
    selected_contact: selectedContact
      ? { id: selectedContact.id, name: selectedContact.name, role: selectedContact.role || null, phone: selectedContact.phone || '', email: selectedContact.email || '' }
      : ((draftClient.phone || draftClient.email) ? { id: null, name: draftClient.name || '', role: null, phone: draftClient.phone || '', email: draftClient.email || '' } : null),
    service_address: serviceAddress ? {
      address_id: serviceAddress.addressId,
      address: serviceAddress.address,
      origin: serviceAddress.origin,
    } : null,
  }
}

// ---------- Términos / datos de pago efectivos (Fase 6.3B) ----------
// "Sin contenido" = ausente, undefined, null, '' o solo espacios — siempre
// normalizado con trim(). Puras y defensivas: un quoteType null/vacío/
// desconocido NUNCA busca ni inventa un override — usa directamente el valor
// general. Esto protege legacy y cualquier caso inesperado futuro.
function normalizeText(v) {
  return (v ?? '').toString().trim()
}

export function resolveEffectiveTerms(config, quoteType) {
  const general = normalizeText(config.terms)
  const specific = quoteType ? normalizeText(config.terms_by_type?.[quoteType]) : ''
  if (general && specific) return general + '\n\n' + specific
  return general || specific || ''
}

export function resolveEffectiveBankInfo(config, quoteType) {
  const specific = quoteType ? normalizeText(config.bank_info_by_type?.[quoteType]) : ''
  if (specific) return specific
  return normalizeText(config.bank_info)
}

// ---------- Company snapshot ----------
// Únicamente columnas reales de app_config, verificadas por introspección.
// Se excluyen a propósito: id, valid_days (vive en quotes.valid_days) y las
// plantillas de envío por correo/whatsapp (son config de notificación, no
// contenido del documento). `terms`/`bank_info` se guardan ya RESUELTOS
// (efectivos para `quoteType`) — nunca se guarda `terms_by_type`/
// `bank_info_by_type` crudos: el documento histórico necesita el resultado
// ya fusionado, no la configuración global completa.
export function buildCompanySnapshot(config, quoteType) {
  return {
    company_name: config.company_name ?? null,
    phone: config.phone ?? null,
    email: config.email ?? null,
    address: config.address ?? null,
    website: config.website ?? null,
    razon_social: config.razon_social ?? null,
    rfc: config.rfc ?? null,
    regimen_fiscal: config.regimen_fiscal ?? null,
    cp_fiscal: config.cp_fiscal ?? null,
    logo_url: config.logo_url ?? null,
    bank_info: resolveEffectiveBankInfo(config, quoteType),
    terms: resolveEffectiveTerms(config, quoteType),
    iva_rate: config.iva_rate ?? null,
    apply_iva: config.apply_iva ?? null,
  }
}
