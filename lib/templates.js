// lib/templates.js
import { formatMoney, currencyOf } from './currency'
import { docLangOf, formatMoneyDoc, formatYmdEn } from './docLang'
import { isPrecontractual, isContracted, isCancelled } from './quoteLifecycle'
import { isExpiredOffer, formatYmdEs } from './quoteValidity'
import { publishedRenewalOf } from './quoteRenewalInfo'

// Textos base de una revisión RENOVADA (editables en Ajustes; mismas columnas que crea fase-n3e-renovacion-migracion.sql). Nunca sustituyen a las plantillas de primer envío.
export const RENEWAL_TEMPLATE_DEFAULTS = {
  renewal_email_subject_template: 'Renovamos la vigencia de tu cotización {folio}',
  renewal_email_body_template: 'Renovamos la vigencia de tu cotización {folio}. Ahora puedes aceptarla hasta el {fecha_vencimiento}. Revisa la versión vigente y, si estás de acuerdo, acéptala aquí: {link}',
  renewal_whatsapp_template: 'Renovamos la vigencia de tu cotización {folio}. Ahora puedes aceptarla hasta el {fecha_vencimiento}. Revisa la versión vigente y, si estás de acuerdo, acéptala aquí: {link}',
  renewal_content_email_subject_template: 'Actualizamos tu cotización {folio}: vigente hasta el {fecha_vencimiento}',
  renewal_content_email_body_template: 'Actualizamos tu cotización {folio} y renovamos su vigencia hasta el {fecha_vencimiento}. Revisa los conceptos, importes y condiciones de esta versión antes de aceptarla: {link}',
  renewal_content_whatsapp_template: 'Actualizamos tu cotización {folio} y renovamos su vigencia hasta el {fecha_vencimiento}. Revisa los conceptos, importes y condiciones de esta versión antes de aceptarla: {link}',
  renewal_update_email_subject_template: 'Actualizamos tu cotización {folio}',
  renewal_update_email_body_template: 'Actualizamos tu cotización {folio}. Su fecha de vencimiento es el {fecha_vencimiento}. Revisa los conceptos, importes y condiciones de esta versión antes de aceptarla: {link}',
  renewal_update_whatsapp_template: 'Actualizamos tu cotización {folio}. Su fecha de vencimiento es el {fecha_vencimiento}. Revisa los conceptos, importes y condiciones de esta versión antes de aceptarla: {link}',
}

// Cotización VENCIDA (todavía pendiente): texto FIJO, no editable. No invita a aceptar ni habla de renovación; informa y pide actualizarla.
export const EXPIRED_MESSAGES = {
  es: {
    subject: 'Tu cotización {folio} está vencida',
    body: 'Hola {cliente}. Tu cotización {folio} venció el {fecha_vencimiento} y requiere actualización.\nPuedes consultarla aquí: {link}\nEscríbenos para actualizarla.',
  },
  en: {
    subject: 'Your quote {folio} has expired',
    body: 'Hello {cliente}. Your quote {folio} expired on {fecha_vencimiento} and needs to be updated.\nYou can view it here: {link}\nContact us to update it.',
  },
}

// Motivo por el que NO se prepara un mensaje, o null. Una vencida sí se puede compartir (tras advertirlo) con el texto de EXPIRED_MESSAGES.
export function sendBlock(rec) {
  if (!rec || rec.status !== 'cotizacion') return null
  if (isCancelled(rec)) return `La cotización ${rec.folio} está cancelada: no se preparó ningún mensaje.`
  return null
}

// En una cotización ya aceptada se quita cualquier oración que invite a aceptarla («acéptala», «puedes aceptarla»…). «Aceptada» y «aceptación» se conservan.
const INVITES = /(?:^|[^\p{L}])(?:ac[eé]pta(?:r|rl[ao]s?|l[ao]s?)?|acepte[ns]?)(?![\p{L}])/iu
export function stripAcceptanceInvites(str) {
  const kept = []
  for (const line of String(str || '').replace(/\r\n/g, '\n').split('\n')) {
    const parts = line.split(/(?<=[.!?])\s+/)
    const rest = parts.filter((s) => !INVITES.test(s))
    if (rest.length === parts.length) kept.push(line)
    else if (rest.join(' ').trim()) kept.push(rest.join(' ').trimEnd())
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export const LINK_PLACEHOLDER = '{link}'

// ¿Alguna de estas plantillas usa {link}? (para no pedir el enlace si no hace falta)
export function templatesUseLink(...templates) {
  return templates.some((t) => typeof t === 'string' && t.includes(LINK_PLACEHOLDER))
}

// Sin enlace (cotización antigua/legacy/sin publicar, contratada o aceptada, recibo, o no se pudo obtener): se OMITE lo que acompaña al {link}
// — así no queda texto suelto del estilo «Revísala y acéptala aquí:» sin dirección — y se colapsan los saltos de línea sobrantes.
// Se quita la ORACIÓN que contiene {link}, no la línea entera: una plantilla de WhatsApp de una sola línea («Hola {cliente}, … Revísala aquí: {link}»)
// conserva su saludo y sus datos. Si la línea solo tenía esa oración, desaparece completa, como siempre. Las plantillas sin {link} no se tocan.
// (Defecto corregido 2026-12-09: antes se descartaba la línea completa y WhatsApp abría la conversación con el mensaje vacío.)
function dropLinkLines(str) {
  if (!str.includes(LINK_PLACEHOLDER)) return str
  const kept = []
  for (const line of str.replace(/\r\n/g, '\n').split('\n')) {
    if (!line.includes(LINK_PLACEHOLDER)) { kept.push(line); continue }
    const rest = line.split(/(?<=[.!?])\s+/).filter((s) => !s.includes(LINK_PLACEHOLDER)).join(' ').trimEnd()
    if (rest.trim()) kept.push(rest)
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n+$/, () => (str.endsWith('\n') ? '\n' : ''))
}

// Plantilla de UNA sola oración cuyo único cierre es el enlace («Hola {cliente}, tu {tipo} {folio} por {total}: {link}»): quitar la oración la dejaría vacía.
// Entonces solo se quita el marcador y los signos que lo introducen; si lo que queda no es un mensaje (menos de 3 palabras fuera de los marcadores), queda vacío.
function withoutLinkOnly(str) {
  const out = str.split(LINK_PLACEHOLDER).join('').replace(/[ \t]*[:：–—-][ \t]*(?=\n|$)/g, '').replace(/[ \t]+(\n|$)/g, '$1').trim()
  return out.replace(/\{[^}]+\}/g, 'x').split(/\s+/).filter(Boolean).length >= 3 ? out : ''
}

// rec viene de la tabla `quotes` (columnas snake_case), config viene de `app_config`.
// extras.link (opcional): enlace público de aceptación YA resuelto por el llamador; vacío/ausente → se omite la línea de {link}.
export function fillTemplate(str, rec, config, extras = {}) {
  const en = docLangOf(rec) === 'en' // idioma GUARDADO del documento (nunca se deduce de la moneda)
  const tipoLower = rec.status === 'recibo' ? (en ? 'receipt' : 'recibo') : (en ? 'quote' : 'cotización')
  const tipoCap = rec.status === 'recibo' ? (en ? 'Receipt' : 'Recibo') : (en ? 'Quote' : 'Cotización')
  const link = typeof extras.link === 'string' ? extras.link : ''
  const map = {
    '{cliente}': rec.client_name || (en ? 'customer' : 'cliente'),
    '{empresa}': config.company_name || '',
    '{folio}': rec.folio,
    '{tipo}': tipoLower,
    '{Tipo}': tipoCap,
    '{total}': en ? formatMoneyDoc(rec.total, currencyOf(rec), 'en') : formatMoney(rec.total, currencyOf(rec)),
    // En una revisión renovada o actualizada, valid_days cuenta desde la emisión original: se dice la fecha efectiva en su lugar.
    '{vigencia}': en ? englishDays(rec.valid_days || config.valid_days) : publishedRenewalOf(rec) ? 'hasta el ' + formatYmdEs(rec.valid_until) : (rec.valid_days || config.valid_days) + ' días',
    '{telefono_empresa}': config.phone || '',
    '{referencia}': rec.related_folio || '',
    '{fecha_vencimiento}': (en ? formatYmdEn(rec.valid_until) : formatYmdEs(rec.valid_until)) || '',
  }
  let out = str || ''
  if (!link) { const dropped = dropLinkLines(out); out = dropped.trim() === '' && out.trim() !== '' ? withoutLinkOnly(out) : dropped }
  Object.keys(map).forEach((k) => {
    out = out.split(k).join(map[k])
  })
  // {link} al final: el enlace se inserta tal cual (nunca se interpreta como plantilla ni se mezcla con los demás valores).
  if (link) out = out.split(LINK_PLACEHOLDER).join(link)
  return isContracted(rec) ? stripAcceptanceInvites(out) : out
}

const englishDays = (n) => `${n} ${Number(n) === 1 ? 'day' : 'days'}`

// Plantillas de mensaje según el IDIOMA GUARDADO del documento y su tipo (cotización o recibo). Se arman al momento de enviar; el mensaje no queda guardado.
//   Español: las plantillas vigentes de Ajustes, como siempre.
//   Inglés: las plantillas TRADUCIDAS Y CONGELADAS en la publicación del documento (doc_lang_data.templates, el recibo las hereda de su cotización).
//     Enviar, descargar o reenviar NO vuelve a traducir ni toma las de Ajustes. Si el documento no las trae, `missing` las nombra y la aplicación
//     NUNCA cae al español sin que la persona lo confirme.
export function messageTemplates(rec, config, now = Date.now()) {
  const lang = docLangOf(rec)
  const isReceipt = rec.status === 'recibo'
  // Vencida: nunca se usan las plantillas de oferta (invitan a aceptar).
  if (isExpiredOffer(rec, now)) {
    const x = EXPIRED_MESSAGES[lang === 'en' ? 'en' : 'es']
    return { lang, expired: true, subject: x.subject, body: x.body, whatsapp: x.body, missing: [] }
  }
  // Revisión renovada o actualizada y todavía abierta: textos específicos. La decisión sale de la revisión PUBLICADA (su snapshot), no de la pantalla ni de si se descargó el PDF.
  const renewal = lang !== 'en' && !isReceipt && isPrecontractual(rec) ? publishedRenewalOf(rec) : null
  if (renewal && renewal.valid_until === rec.valid_until) {
    const prefix = { validity: 'renewal_', content: 'renewal_content_', update: 'renewal_update_' }[renewal.kind]
    const pick = (k) => (String((config && config[prefix + k]) || '').trim() ? config[prefix + k] : RENEWAL_TEMPLATE_DEFAULTS[prefix + k])
    return { lang, renewal: renewal.kind, subject: pick('email_subject_template'), body: pick('email_body_template'), whatsapp: pick('whatsapp_template'), missing: [] }
  }
  if (lang !== 'en') {
    return {
      lang,
      subject: isReceipt ? config.receipt_email_subject_template : config.email_subject_template,
      body: isReceipt ? config.receipt_email_body_template : config.email_body_template,
      whatsapp: isReceipt ? config.receipt_whatsapp_template : config.whatsapp_template,
      missing: [],
    }
  }
  const t = rec.doc_lang_data && typeof rec.doc_lang_data === 'object' && rec.doc_lang_data.templates && typeof rec.doc_lang_data.templates === 'object' ? rec.doc_lang_data.templates : {}
  const pick = (k) => (typeof t[(isReceipt ? 'receipt_' : '') + k] === 'string' ? t[(isReceipt ? 'receipt_' : '') + k] : '')
  const out = { lang, subject: pick('email_subject'), body: pick('email_body'), whatsapp: pick('whatsapp'), missing: [] }
  const labels = { subject: 'asunto del correo', body: 'cuerpo del correo', whatsapp: 'mensaje de WhatsApp' }
  for (const k of ['subject', 'body', 'whatsapp']) if (!out[k].trim()) out.missing.push(labels[k])
  return out
}
