// lib/publicText.js — textos de la página pública /q/[token] en español e inglés (sin React, sin red).
// Idioma = el del DOCUMENTO (doc_lang), nunca el del navegador. Antes de cargar el documento (o en estados sin documento) el enlace trae `&l=en`.
// El español es EXACTAMENTE el texto que la página ya tenía; el inglés sale de INVENTARIO-TEXTOS-ES-EN (aprobado en D1–D6).
// Los textos del consentimiento por versión (1 = español, 2 = inglés) se repiten en la base (quote_consent_text); una prueba compara ambos.

export const PUBLIC_LANGS = ['es', 'en']
export const langOfHint = (l) => (l === 'en' ? 'en' : 'es')

// Versión de consentimiento que corresponde al idioma del documento.
export const CONSENT_BY_LANG = { es: 1, en: 2 }
export const CONSENT_TEXTS = {
  1: 'He revisado esta versión de la cotización y acepto sus conceptos, importes y condiciones.',
  2: 'I have reviewed this version of the quote and I accept its items, amounts and terms.',
}
export const consentVersionFor = (lang) => CONSENT_BY_LANG[lang === 'en' ? 'en' : 'es']

const ES = {
  tabTitle: 'Cotización',
  docTitle: (folio) => `Cotización ${folio}`,
  customer: 'Cliente', date: 'Fecha', validity: 'Vigencia', validUntil: (d) => `Hasta el ${d}`, renewed: 'Cotización renovada', renewedDetail: (updated, until) => `Actualizada el ${updated}. Nueva fecha de vencimiento: ${until}.`, updated: 'Cotización actualizada', updatedDetail: (updated, until, renewed) => `Actualizada el ${updated}. Vence el ${until} (vigencia renovada el ${renewed}).`, version: 'Versión', estimatedTime: 'Tiempo estimado',
  serviceAddress: 'Dirección del servicio', currency: 'Moneda', usdName: 'Dólares estadounidenses (USD)', fxRef: 'Tipo de cambio de referencia',
  items: 'Conceptos', item: 'Concepto', qty: 'Cant.', price: 'Precio', amount: 'Importe', noItems: 'Esta cotización no tiene conceptos para mostrar.', itemFallback: 'Concepto',
  subtotal: 'Subtotal', discount: 'Descuento', discountPct: (x) => `Descuento (${x}%)`, vat: 'IVA', vatPct: (x) => `IVA (${x}%)`, total: 'Total', totalUsd: 'Total (USD)',
  notes: 'Notas', terms: 'Términos y condiciones', company: 'Empresa', phone: 'Teléfono', email: 'Correo', address: 'Dirección', website: 'Sitio web',
  logoOf: (n) => `Logotipo de ${n}`, logoGeneric: 'Logotipo de la empresa', footer: 'Documento de consulta. Si tienes dudas, contacta a la empresa.',
  accept: 'Aceptar cotización', fullName: 'Nombre completo de quien acepta', nameHelp: 'El nombre que escribas no se almacena; solo se utiliza en esta pantalla para confirmar tu conformidad con la cotización.',
  reviewed: 'He revisado la versión vigente', recordsNote: (c) => `Al aceptar se registran la fecha, la versión de la cotización (${c}) y tu conformidad. Tu nombre no se guarda.`,
  sending: 'Enviando…', wait: (n) => `Espera ${n} s`, checkStatus: 'Verificar estado',
  stale: 'Este enlace corresponde a una versión anterior. Revisa la versión vigente antes de aceptarla.',
  unsupported: 'Esta cotización no se puede aceptar desde esta página. Contacta a la empresa.',
  accepted: 'Cotización aceptada', alreadyAccepted: 'Esta cotización ya había sido aceptada',
  recorded: 'Registramos tu aceptación. Conserva esta pantalla como referencia.', confirmed: 'Confirmamos que tu aceptación quedó registrada.',
  alreadyVersion: (c) => `Ya se aceptó la versión ${c}.`,
  mismatchA: 'La versión que estabas viendo ', mismatchB: 'no', mismatchC: (c) => ` es la que se aceptó. Se aceptó la versión ${c}. Si tienes dudas, contacta a la empresa.`,
  quote: 'Cotización', statedName: 'Nombre declarado', acceptedOn: 'Fecha de aceptación', acceptedVersion: 'Versión aceptada',
  nameNote: 'El nombre se muestra solo en esta pantalla y no se almacena; no es una verificación de identidad.',
  loading: 'Cargando cotización…',
  invalidTitle: 'Enlace no válido', invalidText: 'Este enlace no es válido o ya no está disponible. Pide a la empresa que te comparta uno nuevo.',
  unpubTitle: 'Cotización aún no disponible', unpubText: 'Esta cotización todavía no está lista para consultarse. Vuelve a intentarlo más tarde o contacta a la empresa.',
  unavTitle: 'Cotización no disponible', unavText: 'Por el momento no es posible mostrar ni aceptar esta cotización. Contacta a la empresa para recibir ayuda.',
  expTitle: 'Cotización vencida', expUntil: (d) => `Esta cotización estuvo vigente hasta el ${d} y ya no se puede aceptar.`, expNoDate: 'Esta cotización ya no está vigente y no se puede aceptar.', expTail: ' Solicita a la empresa que la actualice: cuando lo haga podrás consultar la versión vigente en este mismo enlace.',
  contrTitle: 'Cotización contratada', contrText: 'Esta cotización ya fue contratada. No necesitas hacer nada más aquí.',
  cancTitle: 'Contratación cancelada', cancText: 'La contratación de esta cotización fue cancelada. Contacta a la empresa si tienes dudas.',
  infoQuote: (f) => `Cotización ${f}`,
  rlTitle: 'Demasiadas consultas', rlText: 'Se hicieron muchas consultas en poco tiempo. Espera unos segundos e inténtalo de nuevo.',
  errTitle: 'No pudimos cargar la cotización', errText: 'Ocurrió un problema al consultar la información. Puedes intentarlo otra vez.',
  retry: 'Reintentar', retryIn: (n) => `Reintentar en ${n} s`,
  nRl: 'Demasiadas consultas. Espera unos segundos e inténtalo de nuevo.', nRefresh: 'No pudimos actualizar la información. Inténtalo de nuevo en unos segundos.',
  nChecking: 'No pudimos confirmar el resultado. Estamos verificando el estado de tu cotización…',
  nUnconfirmed: 'Todavía no podemos confirmar si tu aceptación quedó registrada. Puedes verificar el estado otra vez; si sigue sin registrarse, puedes volver a enviarla con seguridad (no se duplica).',
  nChangedOpen: 'La cotización cambió mientras la revisabas. Revisa la versión vigente y vuelve a confirmar para aceptarla.', nChangedOther: 'La cotización cambió. Actualiza la página para ver la versión vigente.',
  nExpired: 'El formulario venció. Lo actualizamos: confirma tus datos y vuelve a pulsar «Aceptar cotización».',
  nManyTries: 'Hiciste demasiados intentos en poco tiempo. Espera un momento antes de volver a intentarlo.',
  nRollback: 'El servicio no está disponible en este momento y no se registró tu aceptación. Inténtalo de nuevo en unos segundos.',
  nGeneric: 'No pudimos procesar la solicitud. Actualiza la página e inténtalo de nuevo.',
  fName: 'Revisa tu nombre: debe tener entre 2 y 120 caracteres, sin caracteres especiales.', fConsent: 'Marca la casilla de conformidad para continuar.',
  fForm: 'No pudimos validar el formulario. Actualiza la página e inténtalo de nuevo.', fDefault: 'Revisa los datos e inténtalo de nuevo.',
  boundaryTitle: 'No pudimos mostrar la cotización', boundaryText: 'Ocurrió un problema inesperado. Puedes intentarlo de nuevo.',
  unitHours: 'horas', unitDays: 'días',
}

const EN = {
  tabTitle: 'Quote',
  docTitle: (folio) => `Quote ${folio}`,
  customer: 'Customer', date: 'Date', validity: 'Validity', validUntil: (d) => `Valid until ${d}`, renewed: 'Renewed quote', renewedDetail: (updated, until) => `Updated on ${updated}. New expiry date: ${until}.`, updated: 'Updated quote', updatedDetail: (updated, until, renewed) => `Updated on ${updated}. Expires on ${until} (validity renewed on ${renewed}).`, version: 'Version', estimatedTime: 'Estimated time',
  serviceAddress: 'Service address', currency: 'Currency', usdName: 'US dollars (USD)', fxRef: 'Reference exchange rate',
  items: 'Items', item: 'Item', qty: 'Qty', price: 'Price', amount: 'Amount', noItems: 'This quote has no items to show.', itemFallback: 'Item',
  subtotal: 'Subtotal', discount: 'Discount', discountPct: (x) => `Discount (${x}%)`, vat: 'VAT', vatPct: (x) => `VAT (${x}%)`, total: 'Total', totalUsd: 'Total (USD)',
  notes: 'Notes', terms: 'Terms and conditions', company: 'Company', phone: 'Phone', email: 'Email', address: 'Address', website: 'Website',
  logoOf: (n) => `${n} logo`, logoGeneric: 'Company logo', footer: 'For reference. If you have questions, contact the company.',
  accept: 'Accept quote', fullName: 'Full name of the person accepting', nameHelp: 'The name you type is not stored; it is only used on this screen to confirm your agreement with the quote.',
  reviewed: 'I have reviewed the current version', recordsNote: (c) => `When you accept, the date, the quote version (${c}) and your agreement are recorded. Your name is not saved.`,
  sending: 'Sending…', wait: (n) => `Wait ${n} s`, checkStatus: 'Check status',
  stale: 'This link is for an earlier version. Please review the current version before accepting it.',
  unsupported: 'This quote cannot be accepted from this page. Please contact the company.',
  accepted: 'Quote accepted', alreadyAccepted: 'This quote had already been accepted',
  recorded: 'Your acceptance has been recorded. Keep this screen for your reference.', confirmed: 'We have confirmed that your acceptance was recorded.',
  alreadyVersion: (c) => `Version ${c} has already been accepted.`,
  mismatchA: 'The version you were viewing is ', mismatchB: 'not', mismatchC: (c) => ` the one that was accepted. Version ${c} was accepted. If you have questions, contact the company.`,
  quote: 'Quote', statedName: 'Stated name', acceptedOn: 'Acceptance date', acceptedVersion: 'Accepted version',
  nameNote: 'The name is shown only on this screen and is not stored; it is not an identity check.',
  loading: 'Loading quote…',
  invalidTitle: 'Invalid link', invalidText: 'This link is not valid or is no longer available. Ask the company to send you a new one.',
  unpubTitle: 'Quote not yet available', unpubText: 'This quote is not ready to be viewed yet. Try again later or contact the company.',
  unavTitle: 'Quote unavailable', unavText: 'This quote cannot be shown or accepted right now. Please contact the company for help.',
  expTitle: 'Quote expired', expUntil: (d) => `This quote was valid until ${d} and can no longer be accepted.`, expNoDate: 'This quote is no longer valid and cannot be accepted.', expTail: ' Ask the company to update it: once they do, you will find the current version at this same link.',
  contrTitle: 'Quote contracted', contrText: 'This quote has already been contracted. There is nothing else you need to do here.',
  cancTitle: 'Contract cancelled', cancText: 'The contract for this quote was cancelled. Contact the company if you have questions.',
  infoQuote: (f) => `Quote ${f}`,
  rlTitle: 'Too many requests', rlText: 'Too many requests in a short time. Wait a few seconds and try again.',
  errTitle: 'We could not load the quote', errText: 'Something went wrong while fetching the information. You can try again.',
  retry: 'Try again', retryIn: (n) => `Try again in ${n} s`,
  nRl: 'Too many requests. Wait a few seconds and try again.', nRefresh: 'We could not refresh the information. Try again in a few seconds.',
  nChecking: 'We could not confirm the result. We are checking the status of your quote…',
  nUnconfirmed: 'We still cannot confirm whether your acceptance was recorded. You can check the status again; if it is still not recorded, you can safely send it again (it will not be duplicated).',
  nChangedOpen: 'The quote changed while you were reviewing it. Review the current version and confirm again to accept it.', nChangedOther: 'The quote has changed. Refresh the page to see the current version.',
  nExpired: 'The form expired. We refreshed it: check your details and press “Accept quote” again.',
  nManyTries: 'Too many attempts in a short time. Wait a moment before trying again.',
  nRollback: 'The service is unavailable right now and your acceptance was not recorded. Try again in a few seconds.',
  nGeneric: 'We could not process the request. Refresh the page and try again.',
  fName: 'Check your name: it must be 2 to 120 characters long, with no special characters.', fConsent: 'Tick the agreement box to continue.',
  fForm: 'We could not validate the form. Refresh the page and try again.', fDefault: 'Check the details and try again.',
  boundaryTitle: 'We could not show the quote', boundaryText: 'Something unexpected went wrong. You can try again.',
  unitHours: 'hours', unitDays: 'days',
}

export const PUBLIC_TEXTS = { es: ES, en: EN }
export const publicText = (lang) => (lang === 'en' ? EN : ES)

export function fieldMessageFor(field, lang) {
  const t = publicText(lang)
  switch (field) {
    case 'name': return t.fName
    case 'consent':
    case 'consent_version': return t.fConsent
    case 'revision':
    case 'nonce':
    case 'body': return t.fForm
    default: return t.fDefault
  }
}
