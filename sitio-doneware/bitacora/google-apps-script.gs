/**
 * Bitácora de solicitudes de DoneWare Systems → Google Drive (hoja de Google Sheets).
 * Recibe el formulario del sitio (POST) y agrega una fila a la hoja «Bitácora».
 * La hoja de cálculo se crea sola, en el Drive de la cuenta que despliega este script.
 * Instrucciones paso a paso: LEEME.md (en esta misma carpeta).
 */

// Correo que recibe un aviso por cada solicitud nueva. Déjalo vacío ("") si no quieres avisos.
var CORREO_AVISO = "donewarecontacto@gmail.com";

// Carpeta de Drive donde se guarda la hoja (es el código que aparece al final de la URL de la carpeta).
// Debe ser una carpeta de la misma cuenta que despliega el script. Vacío ("") = raíz de «Mi unidad».
var CARPETA_ID = "18Ooc5W6vIgCkV3Gk4YEU6f8Ynk4kB1qT";

var NOMBRE_LIBRO = "Bitácora de solicitudes DoneWare";
var HOJA = "Bitácora";
var ENCABEZADOS = ["Folio", "Fecha", "Estatus", "Nombre", "Empresa o institución", "Teléfono", "Correo", "Tipo de cliente", "Servicio de interés", "Proyecto", "Origen", "Notas de seguimiento"];

/** Ejecútala UNA vez desde el editor (botón ▶) para autorizar permisos y crear la hoja en tu Drive. */
function configurar() {
  var libro = obtenerLibro();
  Logger.log("Hoja lista en tu Drive: " + libro.getUrl());
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    var d = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (d.web) return salida({ ok: true }); // trampa para bots
    if (d.formulario === "arco") return guardarArco(d); // solicitudes de derechos ARCO (página arco.html)

    var obligatorios = ["nombre", "empresa", "telefono", "correo", "tipo", "servicio"]; // «mensaje» es opcional
    for (var i = 0; i < obligatorios.length; i++) {
      if (!String(d[obligatorios[i]] || "").trim()) return salida({ ok: false, error: "faltan campos" });
    }

    var hoja = obtenerHoja();
    hoja.appendRow([
      d.folio, new Date(), "Nuevo", d.nombre, d.empresa, d.telefono, d.correo,
      d.tipo, d.servicio, d.mensaje, d.origen, ""
    ].map(limpiar));

    if (CORREO_AVISO) {
      try {
        MailApp.sendEmail(CORREO_AVISO, "Nueva solicitud web " + d.folio + " — " + limpiar(d.nombre),
          "Tipo: " + d.tipo + "\nServicio: " + d.servicio + "\nEmpresa/institución: " + d.empresa +
          "\nTeléfono: " + d.telefono + "\nCorreo: " + d.correo + "\n\nProyecto:\n" + (d.mensaje || "(sin detalle)") +
          "\n\nHoja: " + obtenerLibro().getUrl());
      } catch (errCorreo) { /* el aviso es opcional: si falla, la solicitud ya quedó guardada */ }
    }
    return salida({ ok: true });
  } catch (err) {
    return salida({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

// ---- Derechos ARCO: se guardan en otra hoja («ARCO») del mismo libro y avisan por correo ----
var HOJA_ARCO = "ARCO";
var ENCABEZADOS_ARCO = ["Folio", "Fecha", "Estatus", "Nombre", "Correo", "Teléfono", "Derecho", "Descripción", "Idioma", "Origen", "Fecha límite de respuesta (20 días hábiles)", "Notas de seguimiento"];

function guardarArco(d) {
  var obligatorios = ["nombre", "correo", "derecho", "descripcion"]; // el teléfono es opcional
  for (var i = 0; i < obligatorios.length; i++) {
    if (!String(d[obligatorios[i]] || "").trim()) return salida({ ok: false, error: "faltan campos" });
  }
  var ahora = new Date();
  var hoja = obtenerHojaArco();
  hoja.appendRow([
    d.folio, ahora, "Nueva", d.nombre, d.correo, d.telefono, d.derecho, d.descripcion, d.idioma, d.origen,
    sumarDiasHabiles(ahora, 20), ""
  ].map(limpiar));
  if (CORREO_AVISO) {
    try {
      MailApp.sendEmail(CORREO_AVISO, "Solicitud ARCO " + d.folio + " — " + d.derecho + " — " + limpiar(d.nombre),
        "Derecho: " + d.derecho + "\nNombre: " + d.nombre + "\nCorreo: " + d.correo + "\nTeléfono: " + (d.telefono || "(no indicó)") +
        "\nIdioma: " + (d.idioma || "es") + "\n\nDescripción:\n" + d.descripcion +
        "\n\nPendiente: responder con el folio, pedir copia de identificación por correo y contestar antes de " +
        Utilities.formatDate(sumarDiasHabiles(ahora, 20), Session.getScriptTimeZone(), "dd/MM/yyyy") + " (20 días hábiles)." +
        "\n\nHoja: " + obtenerLibro().getUrl());
    } catch (errCorreo) { /* el aviso es opcional: la solicitud ya quedó guardada */ }
  }
  return salida({ ok: true });
}

function obtenerHojaArco() {
  var libro = obtenerLibro();
  var hoja = libro.getSheetByName(HOJA_ARCO);
  if (!hoja) {
    hoja = libro.insertSheet(HOJA_ARCO);
    hoja.appendRow(ENCABEZADOS_ARCO);
    hoja.setFrozenRows(1);
    hoja.getRange(1, 1, 1, ENCABEZADOS_ARCO.length).setFontWeight("bold").setBackground("#FFEBD6");
    var regla = SpreadsheetApp.newDataValidation().requireValueInList(["Nueva", "Identidad solicitada", "En trámite", "Respondida", "Negada con motivo"], true).build();
    hoja.getRange(2, 3, 2000, 1).setDataValidation(regla);
    hoja.getRange(2, 2, 2000, 1).setNumberFormat("dd/mm/yyyy hh:mm");
    hoja.getRange(2, 11, 2000, 1).setNumberFormat("dd/mm/yyyy");
    hoja.setColumnWidths(1, ENCABEZADOS_ARCO.length, 150);
    hoja.setColumnWidth(8, 360);
  }
  return hoja;
}

// Suma días hábiles (lunes a viernes). No considera días festivos oficiales: revísalos al responder.
function sumarDiasHabiles(desde, dias) {
  var f = new Date(desde.getTime()), n = 0;
  while (n < dias) { f.setDate(f.getDate() + 1); var s = f.getDay(); if (s !== 0 && s !== 6) n++; }
  return f;
}

function doGet() { return salida({ ok: true, servicio: "Bitácora DoneWare" }); }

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

// Evita que Google Sheets interprete un texto como fórmula (=, +, -, @)
function limpiar(v) {
  if (v instanceof Date) return v;
  var s = String(v == null ? "" : v).slice(0, 1500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function salida(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
