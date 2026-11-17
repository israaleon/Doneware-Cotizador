/**
 * DoneWare Systems — Apps Script (cuenta donewarecontacto@gmail.com). Hace DOS cosas:
 *
 *  1) COTIZACIONES: recibe el formulario de cotización del sitio (POST), lo guarda en la hoja «Bitácora» de Google Sheets y avisa por correo.
 *     Responde un JSON que el sitio LEE: solo muestra «recibimos tu solicitud» cuando aquí se confirmó el registro.
 *  2) AVISO DE SOLICITUDES ARCO: las solicitudes ARCO YA NO se guardan aquí: se guardan en la base Supabase de Donnie (módulo «Solicitudes ARCO»).
 *     Esa base llama a este script (accion "notificar_arco") solo para ENVIAR el correo de aviso con folio, derechos y fecha límite (sin datos personales).
 *
 * La hoja de cálculo se crea sola, en el Drive de la cuenta que despliega este script.
 * Instrucciones paso a paso: LEEME.md (en esta misma carpeta).
 */

// Correo que recibe un aviso por cada solicitud nueva. Déjalo vacío ("") si no quieres avisos.
var CORREO_AVISO = "donewarecontacto@gmail.com";

// Carpeta de Drive donde se guarda la hoja (es el código que aparece al final de la URL de la carpeta).
// Debe ser una carpeta de la misma cuenta que despliega el script. Vacío ("") = raíz de «Mi unidad».
var CARPETA_ID = "18Ooc5W6vIgCkV3Gk4YEU6f8Ynk4kB1qT";

var NOMBRE_LIBRO = "Bitácora de solicitudes DoneWare";

// ---- Criterio de conservación de cotizaciones (DECISIÓN OPERATIVA del responsable, no un plazo de ley; debe coincidir con el aviso de privacidad) ----
var MESES_CONSERVACION_COTIZACIONES = 24; // desde la fecha de la solicitud (o del último contacto, si lo anotas en «Notas de seguimiento»)

// ---------------------------------------------------------------------------------------------------------------------
var HOJA = "Bitácora";
var ENCABEZADOS = ["Folio", "Fecha", "Estatus", "Nombre", "Empresa o institución", "Teléfono", "Correo", "Tipo de cliente", "Servicio de interés", "Proyecto", "Origen", "Notas de seguimiento",
  "Aceptó el aviso de privacidad", "Versión del aviso", "Fecha de aceptación", "Aviso por correo"];

/** Ejecútala UNA vez desde el editor (botón ▶) para autorizar permisos y crear la hoja en tu Drive. */
function configurar() {
  var libro = obtenerLibro();
  Logger.log("Hoja lista en tu Drive: " + libro.getUrl());
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  var tieneLock = false;
  try {
    lock.waitLock(20000);
    tieneLock = true;
    var d;
    try { d = JSON.parse((e && e.postData && e.postData.contents) || "{}"); }
    catch (x) { return salida({ ok: false, error: "datos_no_validos" }); }
    if (d.accion === "notificar_arco") return notificarArco(d); // llamada de la base de Donnie: solo envía el correo
    if (d.accion === "responder_arco") return responderArco(d); // llamada del servidor de Donnie: envía la respuesta al solicitante (exige clave)
    if (d.web) return salida({ ok: true, folio: "-", recibido: new Date().toISOString() }); // trampa para bots: éxito aparente, no se guarda nada
    return guardarCotizacion(d);
  } catch (err) {
    // un fallo aquí es de REGISTRO (no de correo): el sitio mostrará que no se pudo registrar
    return salida({ ok: false, error: "registro", detalle: String(err).slice(0, 200) });
  } finally {
    if (tieneLock) { try { lock.releaseLock(); } catch (x) {} }
  }
}

function doGet() { return salida({ ok: true, servicio: "Bitácora DoneWare" }); }

// ===================================================== Cotizaciones =====================================================
function guardarCotizacion(d) {
  var obligatorios = ["nombre", "empresa", "telefono", "correo", "tipo", "servicio", "folio"]; // «mensaje» es opcional
  for (var i = 0; i < obligatorios.length; i++) {
    if (!String(d[obligatorios[i]] || "").trim()) return salida({ ok: false, error: "faltan_campos", campo: obligatorios[i] });
  }
  if (!correoValido(d.correo)) return salida({ ok: false, error: "correo_no_valido" });
  // Evidencia del consentimiento: sin aceptación del aviso y su versión no se registra la solicitud.
  if (d.acepto !== true || !String(d.avisoVersion || "").trim()) return salida({ ok: false, error: "falta_aceptacion_aviso" });

  var hoja = obtenerHoja();
  var folio = String(d.folio).slice(0, 40);
  // Envío repetido (reintento tras un fallo de red): no se duplica la fila
  if (existeEnColumna(hoja, 1, folio)) return salida({ ok: true, folio: folio, recibido: new Date().toISOString(), duplicado: true });

  var ahora = new Date();
  var fila = escribirFila(hoja, ENCABEZADOS, {
    "Folio": folio, "Fecha": ahora, "Estatus": "Nuevo", "Nombre": d.nombre, "Empresa o institución": d.empresa, "Teléfono": d.telefono,
    "Correo": d.correo, "Tipo de cliente": d.tipo, "Servicio de interés": d.servicio, "Proyecto": d.mensaje, "Origen": d.origen,
    "Aceptó el aviso de privacidad": "Sí", "Versión del aviso": String(d.avisoVersion).slice(0, 20), "Fecha de aceptación": ahora
  });

  var aviso = avisarPorCorreo("Nueva solicitud web " + folio + " — " + limpiar(d.nombre),
    "Tipo: " + d.tipo + "\nServicio: " + d.servicio + "\nEmpresa/institución: " + d.empresa +
    "\nTeléfono: " + d.telefono + "\nCorreo: " + d.correo + "\n\nProyecto:\n" + (d.mensaje || "(sin detalle)") +
    "\n\nAviso de privacidad aceptado: versión " + d.avisoVersion + "\nHoja: " + obtenerLibro().getUrl());
  anotarAviso(hoja, fila, aviso);
  return salida({ ok: true, folio: folio, recibido: ahora.toISOString(), aviso: aviso.estado });
}

// ============================================== Aviso de solicitudes ARCO ===============================================
// Llamado por la base de Donnie (pg_net) al llegar una solicitud ARCO. SOLO envía el correo a CORREO_AVISO; no guarda nada.
// El mensaje lleva folio, derechos, calidad, fecha límite y el enlace a Donnie: NUNCA nombre, correo ni teléfono del solicitante.
function notificarArco(d) {
  var folio = String(d.folio || "");
  if (!/^ARCO-\d{4}-\d{4}$/.test(folio)) return salida({ ok: false, error: "folio_no_valido" });
  var derechos = limpiar(String(d.derechos || "").slice(0, 200));
  var calidad = d.calidad === "representante" ? "Representante" : "Titular";
  var limite = /^\d{4}-\d{2}-\d{2}$/.test(String(d.limite || "")) ? String(d.limite) : "(ver Donnie)";
  var url = /^https:\/\/[^\s]{1,280}$/.test(String(d.url || "")) ? String(d.url) : "";
  var aviso = avisarPorCorreo("Solicitud ARCO " + folio + " — " + derechos,
    "Llegó una solicitud de derechos ARCO.\n\nFolio: " + folio + "\nDerechos: " + derechos + "\nCalidad: " + calidad + "\nFecha límite de respuesta: " + limite +
    " (20 días hábiles desde la recepción)\n\n" + (url ? "Ábrela y dale seguimiento en Donnie (Solicitudes ARCO):\n" + url : "Ábrela en Donnie → Solicitudes ARCO.") +
    "\n\nPendiente: pedir al solicitante su identificación por correo citando el folio y registrar cada paso en Donnie.");
  return salida({ ok: true, aviso: aviso.estado });
}

// ======================================== Respuesta al solicitante ARCO (desde Donnie) ====================================
// Llamado SOLO por el servidor de Donnie (/api/arco/send-reply). Envía UN correo desde esta cuenta al solicitante.
// SEGURIDAD: exige la clave compartida guardada en Configuración del proyecto → Propiedades de la secuencia de comandos → CLAVE_DONNIE
// (el mismo valor que ARCO_MAIL_KEY en el servidor de Donnie). Sin esa propiedad o con otra clave, NO envía nada (falla cerrado).
// Sin la clave, cualquiera que conociera la URL del script podría usarlo para mandar correos a quien quisiera.
// Restricciones adicionales: el asunto debe empezar con «ARCO <folio>», el cuerpo máximo 6000 caracteres y un mismo idEnvio no se envía dos veces (6 h).
function responderArco(d) {
  var clave = PropertiesService.getScriptProperties().getProperty("CLAVE_DONNIE");
  if (!clave || String(d.clave || "") !== clave) return salida({ ok: false, error: "no_autorizado" });
  var folio = String(d.folio || "");
  if (!/^ARCO-\d{4}-\d{4}$/.test(folio)) return salida({ ok: false, error: "folio_no_valido" });
  var para = String(d.para || "").trim();
  if (!correoValido(para) || para.length > 120) return salida({ ok: false, error: "correo_no_valido" });
  var asunto = String(d.asunto || "").trim();
  if (asunto.length > 200 || asunto.indexOf("ARCO " + folio) !== 0) return salida({ ok: false, error: "asunto_no_valido" });
  var cuerpo = String(d.cuerpo || "").trim();
  if (!cuerpo || cuerpo.length > 6000) return salida({ ok: false, error: "cuerpo_no_valido" });
  var id = String(d.idEnvio || "").slice(0, 60);
  var cache = CacheService.getScriptCache();
  if (id && cache.get("rsp_" + id)) return salida({ ok: true, duplicado: true });
  var opciones = { name: "DoneWare Systems" };
  if (CORREO_AVISO) opciones.replyTo = CORREO_AVISO;
  var enHilo = false;
  try {
    enHilo = responderEnHilo(folio, para, cuerpo, opciones);   // si ya hay una conversación de este folio con esta persona, responde dentro de ella
    if (!enHilo) MailApp.sendEmail(para, asunto, cuerpo, opciones);   // primera vez (o sin permiso de Gmail): conversación nueva
  } catch (err) {
    return salida({ ok: false, error: "correo", detalle: String(err).slice(0, 120) });
  }
  if (id) cache.put("rsp_" + id, "1", 21600);
  return salida({ ok: true, hilo: enHilo });
}

// Busca en esta cuenta la conversación «ARCO <folio>» con ese solicitante y responde dentro de ella (mismo hilo en Gmail de ambos).
// Si el último mensaje es del solicitante, responde a él; si el último es nuestro, responde a los mismos destinatarios. Devuelve true si respondió.
// Cualquier problema (sin permiso de Gmail, sin hilo, mensaje de otra persona) devuelve false SIN enviar: el llamador manda un correo nuevo.
function responderEnHilo(folio, para, cuerpo, opciones) {
  var hilo = null;
  try {
    var hilos = GmailApp.search('subject:"ARCO ' + folio + '" (from:' + para + ' OR to:' + para + ')', 0, 5);
    for (var i = 0; i < hilos.length && !hilo; i++) {
      var ms = hilos[i].getMessages();
      var todosDelFolio = ms.length > 0 && ms[0].getSubject().indexOf("ARCO " + folio) !== -1;
      var participa = ms.some(function (m) { return (m.getFrom() + "," + m.getTo()).toLowerCase().indexOf(para.toLowerCase()) !== -1; });
      if (todosDelFolio && participa) hilo = hilos[i];
    }
  } catch (err) { return false; }
  if (!hilo) return false;
  var mensajes = hilo.getMessages(), ultimo = mensajes[mensajes.length - 1];
  var delSolicitante = ultimo.getFrom().toLowerCase().indexOf(para.toLowerCase()) !== -1;
  var para_ok = delSolicitante || ultimo.getTo().toLowerCase().indexOf(para.toLowerCase()) !== -1;   // nunca responder a un tercero
  if (!para_ok) return false;
  if (delSolicitante) ultimo.reply(cuerpo, opciones); else hilo.reply(cuerpo, opciones);
  return true;
}

/** Ejecútala UNA vez desde el editor (botón ▶) para autorizar el permiso de Gmail que permite responder dentro del mismo hilo. */
function autorizarGmail() {
  Logger.log("Gmail autorizado. Hilos encontrados con 'ARCO': " + GmailApp.search('subject:"ARCO ARCO-"', 0, 1).length);
}

// ================================================= Revisión programada ==================================================
/** Ejecútala UNA vez desde el editor para programar una revisión diaria de conservación de cotizaciones. Autoriza el permiso de activadores. */
function instalarRevisionDiaria() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "revisionDiaria") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("revisionDiaria").timeBased().everyDays(1).atHour(8).create();
  Logger.log("Revisión diaria programada (≈8:00).");
}

/** Avisa por correo de las cotizaciones que ya cumplieron su plazo de conservación. NO borra nada. (Los vencimientos y la retención de ARCO se ven en Donnie.) */
function revisionDiaria() {
  var partes = [];
  var hoja = obtenerHoja(), enc = encabezadosActuales(hoja), n = hoja.getLastRow() - 1;
  if (n > 0) {
    var datos = hoja.getRange(2, 1, n, enc.length).getValues(), hoy = new Date(), iFol = enc.indexOf("Folio"), iFe = enc.indexOf("Fecha"), iNom = enc.indexOf("Nombre");
    var viejas = [];
    datos.forEach(function (f, i) { if (f[iFol] && f[iFe] instanceof Date && mesesDesde(f[iFe], hoy) >= MESES_CONSERVACION_COTIZACIONES) viejas.push(f[iFol] + " — " + f[iNom] + " — " + Utilities.formatDate(f[iFe], Session.getScriptTimeZone(), "dd/MM/yyyy") + " (fila " + (i + 2) + ")"); });
    if (viejas.length) partes.push("Cotizaciones que ya cumplieron " + MESES_CONSERVACION_COTIZACIONES + " meses (revisar contacto reciente y eliminar o anonimizar):\n" + viejas.join("\n"));
  }
  if (partes.length && CORREO_AVISO) {
    try { MailApp.sendEmail(CORREO_AVISO, "Revisión DoneWare: pendientes de privacidad", partes.join("\n\n") + "\n\nHoja: " + obtenerLibro().getUrl()); }
    catch (e) { Logger.log("No se pudo enviar el correo de revisión: " + e); }
  }
  Logger.log(partes.length ? partes.join("\n\n") : "Sin pendientes.");
}

// ===================================================== Utilidades =======================================================
function correoValido(c) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(c || "").trim()); }

// Envía el aviso interno. Un fallo de correo NO invalida el registro: se anota en la hoja y se informa aparte.
function avisarPorCorreo(asunto, cuerpo) {
  if (!CORREO_AVISO) return { estado: "omitido", texto: "Omitido" };
  try { MailApp.sendEmail(CORREO_AVISO, asunto, cuerpo); return { estado: "enviado", texto: "Enviado" }; }
  catch (err) { return { estado: "fallido", texto: "Falló: " + String(err).slice(0, 120) }; }
}
function anotarAviso(hoja, fila, aviso) {
  try { hoja.getRange(fila, encabezadosActuales(hoja).indexOf("Aviso por correo") + 1).setValue(aviso.texto); } catch (e) {}
}

// Abre la hoja de cálculo guardada; si no existe todavía, la crea en el Drive de la cuenta.
function obtenerLibro() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("LIBRO_ID");
  if (id) {
    try { return SpreadsheetApp.openById(id); } catch (e) { /* se borró o ya no es accesible: se crea otra */ }
  }
  var libro = SpreadsheetApp.create(NOMBRE_LIBRO);
  props.setProperty("LIBRO_ID", libro.getId());
  if (CARPETA_ID) {
    try { DriveApp.getFileById(libro.getId()).moveTo(DriveApp.getFolderById(CARPETA_ID)); }
    catch (e) { Logger.log("No se pudo mover la hoja a la carpeta (queda en Mi unidad): " + e); }
  }
  return libro;
}

function obtenerHoja() {
  var libro = obtenerLibro();
  var hoja = libro.getSheetByName(HOJA);
  if (!hoja) {
    hoja = libro.getSheets()[0].setName(HOJA);
    hoja.clear();
    hoja.appendRow(ENCABEZADOS);
    hoja.setFrozenRows(1);
    hoja.getRange(1, 1, 1, ENCABEZADOS.length).setFontWeight("bold").setBackground("#E8EFFF");
    // Lista desplegable de estatus para el seguimiento manual
    var regla = SpreadsheetApp.newDataValidation().requireValueInList(["Nuevo", "Contactado", "Cotizado", "Ganado", "Perdido"], true).build();
    hoja.getRange(2, 3, 2000, 1).setDataValidation(regla);
    hoja.getRange(2, 2, 2000, 1).setNumberFormat("dd/mm/yyyy hh:mm");
    hoja.setColumnWidths(1, ENCABEZADOS.length, 150);
    hoja.setColumnWidth(10, 320);
  }
  return hoja;
}

function encabezadosActuales(hoja) {
  var ult = hoja.getLastColumn();
  return ult ? hoja.getRange(1, 1, 1, ult).getValues()[0] : [];
}

// Escribe una fila según los NOMBRES de columna (agrega al final las que falten, así las hojas existentes no se rompen). Devuelve el número de fila.
function escribirFila(hoja, encabezados, valores) {
  var actual = encabezadosActuales(hoja);
  var faltan = encabezados.filter(function (h) { return actual.indexOf(h) < 0; });
  if (faltan.length) {
    hoja.getRange(1, actual.length + 1, 1, faltan.length).setValues([faltan]).setFontWeight("bold");
    actual = actual.concat(faltan);
  }
  var fila = actual.map(function (h) { return Object.prototype.hasOwnProperty.call(valores, h) ? limpiar(valores[h]) : ""; });
  hoja.appendRow(fila);
  return hoja.getLastRow();
}

function buscarFila(hoja, columna, texto) {
  if (hoja.getLastRow() < 2) return 0;
  var r = hoja.getRange(2, columna, hoja.getLastRow() - 1, 1).createTextFinder(texto).matchEntireCell(true).findNext();
  return r ? r.getRow() : 0;
}
function existeEnColumna(hoja, columna, texto) { return buscarFila(hoja, columna, texto) > 0; }

function mesesDesde(desde, hasta) { return (hasta.getFullYear() - desde.getFullYear()) * 12 + (hasta.getMonth() - desde.getMonth()) - (hasta.getDate() < desde.getDate() ? 1 : 0); }

// Evita que Google Sheets interprete un texto como fórmula (=, +, -, @)
function limpiar(v) {
  if (v instanceof Date) return v;
  if (Array.isArray(v)) v = v.join(", ");
  var s = String(v == null ? "" : v).slice(0, 1500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function salida(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
