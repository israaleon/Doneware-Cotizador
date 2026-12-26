// lib/settingsTour.js — N3-K1: textos de la guía que se abre después de reiniciar una sección. `target` es un selector dentro de Ajustes;
// `wrap` sube hasta el contenedor que se resalta. Un paso cuyo campo no existe en pantalla se omite.
const field = (key, title, what, how) => ({ id: key, target: `[data-key="${key}"]`, wrap: '.dn-cfg-field, .dn-cfg-check', title, what, how })
const block = (id, target, title, what, how) => ({ id, target, wrap: null, title, what, how })
const save = (what, how) => block('guardar', '[data-testid="savebar"]', 'Guardar cambios', what, how)

const VARS = 'Puedes usar variables entre llaves, como {cliente}, {folio} o {total}: se sustituyen al enviar.'
const renewal = (prefix, title, when) => ({
  id: prefix, target: `[data-testid="group-${prefix}"]`, wrap: '.dn-cfg-fold', title,
  what: `Los tres mensajes que se usan cuando ${when}.`,
  how: 'Toca el título para abrirlo. Asunto del correo: una línea con {folio}. Cuerpo del correo y WhatsApp: saludo, qué cambió, {fecha_vencimiento} y {link}. Si dejas uno vacío se usa el texto base.',
})

export const TOURS = {
  empresa: [
    field('company_name', 'Nombre de la empresa', 'Encabeza tus cotizaciones y recibos, y firma tus mensajes.', 'Escríbelo como quieres que lo lea el cliente. Es obligatorio.'),
    field('phone', 'Teléfono', 'Aparece en tus documentos para que el cliente te llame.', 'Exactamente 10 dígitos, sin espacios ni signos. Es obligatorio.'),
    field('email', 'Correo de la empresa', 'Aparece en tus documentos como correo de contacto.', 'Un correo completo, por ejemplo nombre@empresa.com. Es obligatorio.'),
    field('address', 'Dirección', 'Aparece en la cabecera de tus documentos.', 'Calle, número, colonia y ciudad. Es obligatoria.'),
    block('logo', '[aria-labelledby="cfg-h-logo"]', 'Logotipo de empresa', 'Se imprime en lo que publiques y se muestra en la barra de Donnie.', 'Sube un PNG o JPG de hasta 1.5 MB, mejor cuadrado. Se guarda al momento. Es opcional.'),
    save('Guarda los datos de la empresa para todo el equipo.', 'Completa los cuatro datos obligatorios y pulsa el botón. Si falta alguno, te lo señala.'),
  ],
  cotizaciones: [
    field('apply_iva', 'Aplicar IVA', 'Decide si las cotizaciones nuevas suman IVA.', 'Déjalo marcado si cobras IVA; desmárcalo si no.'),
    field('iva_rate', 'Porcentaje de IVA', 'Es la tasa que se calcula al publicar.', 'Un número de 0 a 100, por ejemplo 16.'),
    field('valid_days', 'Vigencia por defecto', 'Días que dura una cotización nueva antes de vencer.', 'Un número entero de 1 o más, por ejemplo 15.'),
    field('terms', 'Términos y condiciones', 'Se imprimen en la cotización.', 'Condiciones de entrega, garantías o cancelación. Puedes dejarlo vacío.'),
    field('bank_info', 'Datos de pago', 'Indican al cliente cómo pagarte. Van en la cotización, no en el recibo.', 'Banco, titular y cuenta o CLABE. Revisa que sean los tuyos. Puedes dejarlo vacío.'),
    block('tipos-terminos', '[aria-labelledby="cfg-h-tipos"]', 'Términos específicos por tipo', 'Condiciones propias de Instalación, Servicio o Venta. Se agregan después de los generales.', 'Toca el tipo para abrirlo y escribe solo lo que sea distinto para él. Opcional.'),
    block('tipos-pago', '[aria-labelledby="cfg-h-tipos"]', 'Datos de pago específicos por tipo', 'Si un tipo se cobra en otra cuenta, reemplazan a los datos generales.', 'Escríbelos completos dentro del tipo que corresponda. Opcional.'),
    save('Aplica el IVA, la vigencia y los textos a lo que publiques desde ahora.', 'El IVA y la vigencia ya tienen valores válidos. Agrega los términos y los datos de pago y pulsa el botón.'),
  ],
  mensajes: [
    block('variables', '[aria-labelledby="cfg-h-vars"]', 'Variables', 'Son los datos que Donnie rellena solo en cada mensaje.', 'Cópialas tal cual, con sus llaves. {link} es el enlace para revisar y aceptar.'),
    field('email_subject_template', 'Cotización · Asunto del correo', 'Es lo primero que ve tu cliente en su bandeja.', 'Una línea corta, por ejemplo con {folio} y {empresa}.'),
    field('email_body_template', 'Cotización · Cuerpo del correo', 'Acompaña a la cotización por correo.', `Saludo, de qué se trata y {link} en una línea propia. ${VARS}`),
    field('whatsapp_template', 'Cotización · WhatsApp', 'Es el texto que se abre en WhatsApp al enviar.', 'Breve y con {link}. Revisa que se lea bien en una pantalla de teléfono.'),
    renewal('renewal_', 'Solo se renovó la vigencia', 'renuevas la fecha sin cambiar el contenido'),
    renewal('renewal_content_', 'Contenido y vigencia actualizados', 'cambias conceptos o importes y además amplías la vigencia'),
    renewal('renewal_update_', 'Contenido actualizado sin ampliar', 'una cotización ya renovada cambia sin ampliar su fecha'),
    field('receipt_email_subject_template', 'Recibo · Asunto del correo', 'Titula el correo con el que envías un recibo.', 'Una línea con {folio}.'),
    field('receipt_email_body_template', 'Recibo · Cuerpo del correo', 'Confirma al cliente lo contratado.', 'Tono de confirmación, con {folio} y {total}.'),
    field('receipt_whatsapp_template', 'Recibo · WhatsApp', 'Mensaje breve para compartir el recibo.', 'Saludo, {folio} y {total}.'),
    save('Guarda las plantillas para todo el equipo.', 'Las plantillas predeterminadas ya cuentan como completas: usa el botón solo si cambias alguna.'),
  ],
  conexiones: [
    block('estado', '[aria-labelledby="cfg-h-google"]', 'Mi Google Calendar', 'Muestra si tu cuenta está conectada. Cada persona conecta la suya.', 'Los servicios que agendes se crean en el calendario de la cuenta conectada.'),
    block('conectar', '[data-testid="google-connect"]', 'Conectar tu cuenta', 'Autoriza a Donnie a crear y actualizar tus eventos.', 'Toca el botón, elige tu cuenta de Google y acepta el permiso de calendario. Puedes hacerlo ahora o después.'),
  ],
}
