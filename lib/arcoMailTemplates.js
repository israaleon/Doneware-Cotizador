// lib/arcoMailTemplates.js — plantillas del correo al solicitante ARCO (español e inglés, según el idioma con el que escribió). Lógica PURA.
// Los espacios que la persona DEBE completar van entre [[dobles corchetes]]; Donnie no deja enviar mientras quede alguno.
// Los datos (acceso) se pegan en el cuerpo: la función de envío NO manda archivos adjuntos.
import { formatDate } from './arcoRequests'

export const BODY_MAX = 6000

export const MAIL_TEMPLATES = [
  { key: 'identidad', label: 'Pedir identificación' },
  { key: 'ampliacion', label: 'Avisar ampliación del plazo' },
  { key: 'respuesta_total', label: 'Responder: atendida por completo' },
  { key: 'respuesta_parcial', label: 'Responder: atendida parcialmente' },
  { key: 'respuesta_negada', label: 'Responder: no procede' },
  { key: 'libre', label: 'Mensaje libre' },
]

export const hasPlaceholders = (text) => /\[\[[^\]]*\]\]/.test(String(text || ''))

export function buildSubject(r) {
  const en = r && r.lang === 'en'
  return `ARCO ${r.folio} — ${en ? 'Response to your ARCO rights request' : 'Respuesta a tu solicitud de derechos ARCO'}`
}

const rightsText = (r) => (r.rights || []).join(', ')
const isRep = (r) => r.capacity === 'representante'

export function buildBody(key, r) {
  const en = r.lang === 'en'
  const name = r.applicant_name || ''
  const rights = rightsText(r)
  const hi = en ? `Hello ${name},` : `Hola ${name}:`
  const bye = en
    ? 'Best regards,\nDoneWare Systems\nPrivacy contact: Israel Abisaí León Canedo\nReply to this email quoting your tracking number if you have any question.'
    : 'Saludos,\nDoneWare Systems\nResponsable de privacidad: Israel Abisaí León Canedo\nSi tienes cualquier duda, responde a este correo citando tu folio.'
  const exec = r.execute_due_on ? formatDate(r.execute_due_on) : '[[fecha]]'
  const protect = en
    ? 'If you do not agree with this answer, you may file a request for protection of rights with the Secretaría Anticorrupción y Buen Gobierno within 15 days from the date of this communication.'
    : 'Si no estás de acuerdo con esta respuesta, puedes presentar una solicitud de protección de derechos ante la Secretaría Anticorrupción y Buen Gobierno dentro de los 15 días siguientes a la fecha de esta comunicación.'

  if (key === 'identidad') {
    return en
      ? `${hi}\n\nWe received your ARCO rights request with tracking number ${r.folio} (${rights}). To handle it we need to verify your identity. Please reply to this email, keeping the tracking number in the subject, with:\n- A legible copy of a valid official ID${isRep(r) ? ' of the data subject and of the person submitting the request, and the document proving the representation (for example, a signed power-of-attorney letter)' : ''}.\n\nWe will use these documents only to verify your identity and delete them when verification ends.\n\n${bye}`
      : `${hi}\n\nRecibimos tu solicitud de derechos ARCO con folio ${r.folio} (${rights}). Para atenderla necesitamos verificar tu identidad. Por favor responde este correo, conservando el folio en el asunto, con:\n- Copia legible de una identificación oficial vigente${isRep(r) ? ' del titular y de quien presenta la solicitud, y el documento que acredite la representación (por ejemplo, carta poder firmada)' : ''}.\n\nUsaremos estos documentos solo para verificar tu identidad y los eliminaremos al concluir la verificación.\n\n${bye}`
  }
  if (key === 'ampliacion') {
    const nd = r.extended_due_on ? formatDate(r.extended_due_on) : '[[nueva fecha límite]]'
    return en
      ? `${hi}\n\nAbout your ARCO rights request ${r.folio}: because of the circumstances of the case, and as the Law allows once, we are extending the period to answer by an equal period. Reason: [[explain the reason]].\n\nNew deadline to communicate our answer: ${nd}.\n\n${bye}`
      : `${hi}\n\nSobre tu solicitud de derechos ARCO ${r.folio}: por las circunstancias del caso, y como la Ley lo permite una sola vez, ampliamos por un periodo igual el plazo para responderte. Motivo: [[explica el motivo]].\n\nNueva fecha límite para comunicarte nuestra respuesta: ${nd}.\n\n${bye}`
  }
  if (key === 'respuesta_total') {
    return en
      ? `${hi}\n\nAbout your ARCO rights request ${r.folio} (${rights}): we analysed it and we can grant it in full.\n\n[[Explain what was done. For Access, paste here the personal data you hold about this person in an understandable format. For Rectification/Cancellation/Opposition/Withdrawal, confirm what changed and when.]]\n\nWhere something still has to be carried out, we will do it within 15 business days from this communication (by ${exec}).\n\n${bye}`
      : `${hi}\n\nSobre tu solicitud de derechos ARCO ${r.folio} (${rights}): la analizamos y procede en su totalidad.\n\n[[Explica qué se hizo. En Acceso, pega aquí los datos personales que tenemos de la persona en un formato comprensible. En Rectificación, Cancelación, Oposición o Revocación, confirma qué cambió y cuándo.]]\n\nSi falta algo por ejecutar, lo haremos dentro de los 15 días hábiles siguientes a esta comunicación (a más tardar el ${exec}).\n\n${bye}`
  }
  if (key === 'respuesta_parcial') {
    return en
      ? `${hi}\n\nAbout your ARCO rights request ${r.folio} (${rights}): we analysed it and it is granted in part.\n\nWhat is granted: [[what was done]]\n\nWhat is left out and why (grounds provided by the Law, art. 33): [[which data or processing is left out, the cause and the reason]]\n\nWhere something still has to be carried out, we will do it within 15 business days from this communication (by ${exec}).\n\n${protect}\n\n${bye}`
      : `${hi}\n\nSobre tu solicitud de derechos ARCO ${r.folio} (${rights}): la analizamos y procede de manera parcial.\n\nLo que procede: [[qué se hizo]]\n\nLo que queda fuera y por qué (causas previstas en la Ley, art. 33): [[qué datos o tratamientos quedan fuera, la causa y el motivo]]\n\nSi falta algo por ejecutar, lo haremos dentro de los 15 días hábiles siguientes a esta comunicación (a más tardar el ${exec}).\n\n${protect}\n\n${bye}`
  }
  if (key === 'respuesta_negada') {
    return en
      ? `${hi}\n\nAbout your ARCO rights request ${r.folio} (${rights}): after analysing it, it cannot be granted.\n\nGround provided by the Law (art. 33) and reason: [[cause (e.g. identity not verified, data not held, rights of a third party, legal impediment, already carried out) and the reason]]\n\n${protect}\n\n${bye}`
      : `${hi}\n\nSobre tu solicitud de derechos ARCO ${r.folio} (${rights}): después de analizarla, no es posible atenderla.\n\nCausa prevista en la Ley (art. 33) y motivo: [[causa (p. ej. no se acreditó la identidad, los datos no están en nuestra posesión, se lesionan derechos de un tercero, impedimento legal, ya se realizó) y el motivo]]\n\n${protect}\n\n${bye}`
  }
  return en ? `${hi}\n\n[[write your message]]\n\n${bye}` : `${hi}\n\n[[escribe tu mensaje]]\n\n${bye}`
}

// Plantilla sugerida según el estado de la solicitud.
export function suggestedTemplate(r) {
  if (!r) return 'libre'
  if (r.status === 'respondida') return r.resolution === 'parcial' ? 'respuesta_parcial' : 'respuesta_total'
  if (r.status === 'negada') return 'respuesta_negada'
  if (r.extended && !r.identity_verified_at) return 'ampliacion'
  if (!r.identity_verified_at) return 'identidad'
  return 'libre'
}
