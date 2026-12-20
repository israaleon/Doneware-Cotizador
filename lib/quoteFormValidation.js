// Validación COMPLETA del formulario de cotización: todas las reglas aplicables se evalúan juntas y se devuelven en el orden en que aparecen en pantalla.
// Módulo puro (sin React ni red). No crea reglas ni campos obligatorios nuevos: compone validateDraft (cliente, conceptos, descuento, tasa USD) con las
// reglas que la pantalla ya aplicaba (tipo, dirección de servicio y vigencia). Teléfono, correo y dirección del cliente siguen siendo opcionales.
import { validateDraft } from './currency'
import { validateFiscal } from './fiscalData'
import { computeValidUntilMX } from './quoteRevision'
import { isValidityPast, formatYmdEs, addDaysYmd } from './quoteValidity'

const ITEM_FIELDS = [['name', 'Descripción'], ['price', 'Precio unitario'], ['qty', 'Cantidad']]

// ctx = { draft, isNew, requiresService, serviceAddress (texto resuelto), servicePending, validityRow (fila cuya emisión fija el vencimiento, o null),
//         editing (se edita una cotización), renewing (vigencia nueva desde hoy) con renewDays y today (YYYY-MM-DD del servidor), now }
// fiscalOriginal: datos fiscales con los que se abrió el cliente (o null en un alta): un dato histórico sin tocar no bloquea.
// -> { errors: { quoteType, name, phone, email, rfc, regimen_fiscal, fx, items, itemErrors, serviceAddress, discount, validity }, list: [{ key, label, message }] }
export function validateQuoteForm({ draft, isNew = true, requiresService = false, serviceAddress = '', servicePending = false, validityRow = null, fiscalOriginal = null, editing = false, renewing = false, renewDays = '', today = '', now = new Date() }) {
  const { errors } = validateDraft(draft)

  if (isNew && !draft.quoteType) errors.quoteType = 'Elige el tipo de cotización.'

  if (requiresService) {
    if (servicePending) errors.serviceAddress = 'Confirma la dirección de servicio: la guardada pertenecía al cliente anterior o no se sabe de quién era (ver el aviso).'
    else if (!String(serviceAddress || '').trim()) errors.serviceAddress = 'Indica la dirección donde se realizará el servicio. Captura la «Dirección» del cliente o elige «Dirección manual distinta».'
  }

  // Vigencia: una versión nueva nunca se publica ya vencida. Al renovar cuentan los días desde hoy; una cotización nueva necesita 1 día o más.
  if (renewing) {
    if (!addDaysYmd(today, renewDays)) errors.validity = 'Escribe cuántos días desde hoy (1 o más) para calcular la nueva vigencia.'
  } else {
    const validUntil = computeValidUntilMX(validityRow ? validityRow.created_at : now, draft.validDays)
    if (!editing && !(Number.isInteger(Number(draft.validDays)) && Number(draft.validDays) >= 1)) errors.validity = 'Escribe los días de vigencia: 1 o más.'
    else if (validUntil && isValidityPast(validUntil, now)) errors.validity = 'Con esos días la cotización vencería el ' + formatYmdEs(validUntil) + ', que ya pasó. Elige una vigencia que termine de hoy en adelante.'
  }

  const fiscalErrors = validateFiscal(draft.client || {}, fiscalOriginal)
  if (fiscalErrors.rfc) errors.rfc = fiscalErrors.rfc
  if (fiscalErrors.regimen_fiscal) errors.regimen_fiscal = fiscalErrors.regimen_fiscal

  const list = []
  const add = (key, label, message) => { if (message) list.push({ key, label, message }) }
  add('quoteType', 'Tipo de cotización', errors.quoteType)
  add('name', 'Nombre / empresa', errors.name)
  add('phone', 'Teléfono', errors.phone)
  add('email', 'Correo', errors.email)
  add('rfc', 'RFC', errors.rfc)
  add('regimen_fiscal', 'Régimen fiscal', errors.regimen_fiscal)
  add('fx', 'Tipo de cambio USD', errors.fx)
  if (!draft.items.length) add('items', 'Conceptos', errors.items)
  draft.items.forEach((_, idx) => {
    const ie = errors.itemErrors[idx] || {}
    ITEM_FIELDS.forEach(([field, label]) => add(`items.${idx}.${field}`, `Concepto ${idx + 1} · ${label}`, ie[field]))
  })
  add('serviceAddress', 'Dirección de servicio', errors.serviceAddress)
  add('discount', 'Descuento', errors.discount)
  add('validity', 'Vigencia', errors.validity)
  return { errors, list }
}
