// lib/docText.js
// Diccionario versionado de los textos DEL SISTEMA que se imprimen en los PDF de cotización y recibo (español / inglés).
//
// Reglas:
// - Una versión ya usada NO se edita: un cambio de redacción crea otra versión (VERSION 2, ...). Cada documento guarda la versión
//   con la que se generó (`doc_dict_version`; sin valor = 1) para que su texto no cambie con el tiempo.
// - Aquí NO hay contenido capturado por una persona (conceptos, notas, términos, datos de pago, unidades fuera de la lista): eso
//   llega traducido por quien lo captura y se resuelve en lib/docLang.js. Nada se traduce automáticamente.
// - Tampoco se traducen nombres propios, direcciones, folios, códigos, cuentas ni cifras: viajan tal cual.
// - Los textos son funciones o cadenas; las funciones reciben datos ya formateados.
// - Texto de recibo: ninguno afirma que hubo un pago (Donnie no registra pagos).

export const DICT_VERSION = 1

const V1 = {
  es: {
    company_default: 'Mi Empresa',
    title_quote: 'COTIZACIÓN',
    title_receipt: 'RECIBO',
    quote_type: { instalacion: 'Instalación', servicio: 'Servicio', venta: 'Venta de productos' },
    folio: 'Folio',
    date: 'Fecha',
    receipt_quote_ref: 'Ref. cotización',
    valid_for: (n) => `Vigencia: ${n} ${Number(n) === 1 ? 'día' : 'días'}`,
    renewed: 'Cotización renovada',
    issued: 'Emisión',
    valid_until: 'Vence',
    customer: 'Cliente',
    address: 'Dirección',
    phone: 'Teléfono',
    email: 'Correo',
    person_type: 'Tipo de persona',
    legal_name: 'Razón social',
    person_kinds: { persona: 'Persona', empresa: 'Empresa' },
    tax_regime: 'Régimen fiscal',
    rfc: 'RFC',
    service_address: 'Dirección de servicio',
    service_place: 'Lugar del servicio',
    currency_usd: (rate) => 'Importes en dólares (USD)' + (rate ? ` · Tipo de cambio de referencia: 1 USD = ${rate} MXN` : ''),
    currency_mxn: null, // en español una cotización en pesos no lleva leyenda de moneda (sin cambios)
    groups: { producto: 'Productos', servicio: 'Servicios', adicional: 'Adicionales' },
    head_typed: ['Concepto', 'Unidad', 'Cantidad', 'P. Unitario', 'Importe'],
    head_plain: ['Descripción', 'Cant.', 'Precio unit.', 'Importe'],
    subtotal: 'Subtotal',
    discount: 'Descuento',
    tax: (rate) => `IVA (${rate}%)`,
    total: 'Total',
    total_usd: 'Total (USD)',
    install_time: 'Tiempo de instalación estimado',
    install_unit: { dias: ['día', 'días'], horas: ['hora', 'horas'] },
    notes: 'Notas',
    payment: 'Datos de pago',
    terms: 'Términos y condiciones',
    signature: 'Nombre y firma de aceptación',
    link_title: 'Revisa y acepta esta cotización en línea',
    link_text:
      'Abre el enlace para ver esta cotización y aceptarla en línea. ' +
      'Antes de aceptar, confirma que la versión que ves coincida con la indicada aquí. Este enlace es personal: no lo compartas.',
    version: 'Versión',
    foot_quote: (folio, code) => `Cotización ${folio} · Versión ${code}`,
    foot_page: (i, n) => `Página ${i} de ${n}`,
    // Recibo nuevo (modelo inmutable): sirve para instalación, servicio y venta, y no afirma pago.
    receipt_footer: 'Contratación confirmada según lo indicado. Gracias por su confianza.',
    // Recibos anteriores (sin datos congelados): conservan su texto de siempre. Solo existe en español.
    receipt_footer_legacy: 'Servicio contratado y pagado según lo indicado. Gracias por su confianza.',
    units: {}, // en español la unidad se imprime como está guardada
  },
  en: {
    company_default: 'My Company',
    title_quote: 'QUOTE',
    title_receipt: 'RECEIPT',
    quote_type: { instalacion: 'Installation', servicio: 'Service', venta: 'Product sale' },
    folio: 'Quote no.',
    folio_receipt: 'Receipt no.',
    date: 'Date',
    receipt_quote_ref: 'Quote ref.',
    valid_for: (n) => `Valid for: ${n} ${Number(n) === 1 ? 'day' : 'days'}`,
    renewed: 'Renewed quote',
    issued: 'Issued',
    valid_until: 'Valid until',
    customer: 'Customer',
    address: 'Address',
    phone: 'Phone',
    email: 'Email',
    person_type: 'Person type',
    legal_name: 'Legal name',
    person_kinds: { persona: 'Individual', empresa: 'Company' },
    tax_regime: 'Tax regime',
    rfc: 'RFC',
    service_address: 'Service address',
    service_place: 'Service location',
    currency_usd: (rate) => 'Amounts in US dollars (USD)' + (rate ? ` · Reference exchange rate: 1 USD = ${rate} MXN` : ''),
    currency_mxn: () => 'Amounts in Mexican pesos (MXN)',
    groups: { producto: 'Products', servicio: 'Services', adicional: 'Additional items' },
    head_typed: ['Item', 'Unit', 'Qty', 'Unit price', 'Amount'],
    head_plain: ['Description', 'Qty', 'Unit price', 'Amount'],
    subtotal: 'Subtotal',
    discount: 'Discount',
    tax: (rate) => `VAT (${rate}%)`,
    total: 'Total',
    total_usd: 'Total (USD)',
    install_time: 'Estimated installation time',
    install_unit: { dias: ['day', 'days'], horas: ['hour', 'hours'] },
    notes: 'Notes',
    payment: 'Payment details',
    terms: 'Terms and conditions',
    signature: 'Name and signature of acceptance',
    link_title: 'Review and accept this quote online',
    link_text:
      'Open the link to view this quote and accept it online. ' +
      'Before accepting, check that the version you see matches the one shown here. This link is personal: do not share it.',
    version: 'Version',
    foot_quote: (folio, code) => `Quote ${folio} · Version ${code}`,
    foot_page: (i, n) => `Page ${i} of ${n}`,
    receipt_footer: 'Order confirmed as indicated. Thank you for your trust.',
    receipt_footer_legacy: null, // no existe: un documento en inglés nunca es un recibo anterior
    // Unidades de la lista del Catálogo (pieza / servicio / mes / hora). Cualquier otra unidad es contenido capturado.
    units: { pieza: 'piece', servicio: 'service', mes: 'month', hora: 'hour' },
  },
}

const VERSIONS = { 1: V1 }

export const DOC_LANGS = ['es', 'en']

// Devuelve el diccionario de un idioma y versión. Una versión desconocida es un error: jamás se cae silenciosamente a otra.
export function getDict(lang, version = DICT_VERSION) {
  const dict = VERSIONS[version]
  if (!dict) throw new Error(`versión de diccionario desconocida: ${version}`)
  if (!dict[lang]) throw new Error(`idioma desconocido: ${lang}`)
  return dict[lang]
}

export function isKnownDictVersion(version) {
  return Object.prototype.hasOwnProperty.call(VERSIONS, version)
}
