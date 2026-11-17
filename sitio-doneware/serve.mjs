// serve.mjs — servidor estático mínimo para ver el sitio en local (sin dependencias) + bitácora local de solicitudes.
// Uso:  node sitio-doneware/serve.mjs   →  http://localhost:4173
//
// POST /api/solicitud  recibe el formulario de cotización o ARCO, lo valida igual que el script de Google y lo agrega a
//                      bitacora/registros/solicitudes.csv o arco.csv (ábrelos con Excel). Responde {ok, folio, recibido}.
// Esto es SOLO para trabajar en local. En el sitio publicado la bitácora es Google Sheets: ver bitacora/LEEME.md.
//
// PANEL DE ADMINISTRACIÓN (solo local): abre  http://localhost:4173/?admin  — ver admin/LEEME.md. Solo funciona desde esta computadora.
import http from "node:http";
import { readFile, mkdir, appendFile, stat } from "node:fs/promises";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 4173;
// el panel vive en admin/ (se carga solo si existe; esa carpeta no se publica)
let admin = null;
try { admin = await import("./admin/rutas.mjs"); } catch { /* sin panel */ }
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".json": "application/json" };

/* ---------- Bitácora local ---------- */
const LOG_DIR = join(root, "bitacora", "registros");
const LOG_FILE = join(LOG_DIR, "solicitudes.csv");
const COLS = ["Folio", "Fecha", "Estatus", "Nombre", "Empresa o institución", "Teléfono", "Correo", "Tipo de cliente", "Servicio de interés", "Proyecto", "Origen", "Notas de seguimiento"];
const hits = new Map(); // límite sencillo por IP: 8 solicitudes por minuto

function csvCell(v) {
  let s = String(v ?? "").replace(/\r?\n/g, " ").trim();
  if (/^[=+\-@\t]/.test(s)) s = "'" + s; // evita que Excel interprete el texto como fórmula
  return '"' + s.replace(/"/g, '""') + '"';
}
function readBody(req, max = 32 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > max) { reject(new Error("grande")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
function json(res, code, obj) { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(obj)); }

/* Mismas reglas que bitacora/google-apps-script.gs (para probar en local sin tocar el sistema de producción) */
const correoOk = (c) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(c ?? "").trim());
const DERECHOS = ["Acceso", "Rectificación", "Cancelación", "Oposición", "Revocación del consentimiento"];
const ARCO_FILE = join(LOG_DIR, "arco.csv");
const COLS_COT = [...COLS, "Aceptó el aviso de privacidad", "Versión del aviso", "Fecha de aceptación"];
const ARCO_COLS = ["Folio", "Fecha de recepción", "Estatus", "Nombre del solicitante", "Calidad", "Nombre del titular (si es representante)", "Correo", "Teléfono", "Derechos solicitados", "Acceso a todos los datos", "Descripción", "Idioma", "Origen", "Versión del aviso mostrada", "Fecha límite de respuesta", "ID de envío"];

async function leerCsv(file) { try { return await readFile(file, "utf8"); } catch { return ""; } }
async function agregarFila(file, cols, fila) {
  await mkdir(LOG_DIR, { recursive: true });
  let existe = true; try { await stat(file); } catch { existe = false; }
  const texto = (existe ? "" : "﻿" + cols.map(csvCell).join(",") + "\r\n") + fila.map((v) => csvCell(String(v ?? "").slice(0, 1500))).join(",") + "\r\n";
  await appendFile(file, texto, "utf8");
}
function sumarHabiles(desde, dias) { const f = new Date(desde); let n = 0; while (n < dias) { f.setDate(f.getDate() + 1); const w = f.getDay(); if (w !== 0 && w !== 6) n++; } return f; }

async function guardarSolicitud(req, res) {
  const ip = req.socket.remoteAddress || "?", now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60000);
  if (recent.length >= 8) return json(res, 429, { ok: false, error: "demasiadas_solicitudes" });
  hits.set(ip, [...recent, now]);

  let d;
  try { d = JSON.parse(await readBody(req)); } catch { return json(res, 400, { ok: false, error: "datos_no_validos" }); }
  if (d.web) return json(res, 200, { ok: true, folio: "-", recibido: new Date().toISOString() }); // trampa para bots
  return d.formulario === "arco" ? guardarArco(d, res) : guardarCotizacion(d, res);
}

async function guardarCotizacion(d, res) {
  const falta = ["nombre", "empresa", "telefono", "correo", "tipo", "servicio", "folio"].find((k) => !String(d[k] ?? "").trim()); // «mensaje» es opcional
  if (falta) return json(res, 400, { ok: false, error: "faltan_campos", campo: falta });
  if (!correoOk(d.correo)) return json(res, 400, { ok: false, error: "correo_no_valido" });
  if (d.acepto !== true || !String(d.avisoVersion ?? "").trim()) return json(res, 400, { ok: false, error: "falta_aceptacion_aviso" });
  const folio = String(d.folio).slice(0, 40);
  const previo = await leerCsv(LOG_FILE);
  if (previo.includes('"' + folio + '"')) return json(res, 200, { ok: true, folio, recibido: new Date().toISOString(), duplicado: true });
  const ahora = new Date().toISOString();
  await agregarFila(LOG_FILE, COLS_COT, [folio, ahora, "Nuevo", d.nombre, d.empresa, d.telefono, d.correo, d.tipo, d.servicio, d.mensaje, d.origen, "", "Sí", d.avisoVersion, ahora]);
  return json(res, 200, { ok: true, folio, recibido: ahora, aviso: "omitido" });
}

async function guardarArco(d, res) {
  const nombre = String(d.nombre ?? "").trim(), correo = String(d.correo ?? "").trim();
  if (!nombre || !correo) return json(res, 400, { ok: false, error: "faltan_campos" });
  if (!correoOk(correo)) return json(res, 400, { ok: false, error: "correo_no_valido" });
  const derechos = [...new Set((Array.isArray(d.derechos) ? d.derechos : []).filter((x) => DERECHOS.includes(x)))];
  if (!derechos.length) return json(res, 400, { ok: false, error: "falta_derecho" });
  const calidad = d.calidad === "representante" ? "Representante" : d.calidad === "titular" ? "Titular" : "";
  if (!calidad) return json(res, 400, { ok: false, error: "falta_calidad" });
  const titular = String(d.titular ?? "").trim();
  if (calidad === "Representante" && !titular) return json(res, 400, { ok: false, error: "falta_nombre_titular" });
  const soloAcceso = derechos.length === 1 && derechos[0] === "Acceso";
  const descripcion = String(d.descripcion ?? "").trim();
  if (!soloAcceso && !descripcion) return json(res, 400, { ok: false, error: "falta_descripcion" });

  const idEnvio = String(d.idEnvio ?? "").slice(0, 60);
  const previo = await leerCsv(ARCO_FILE);
  if (idEnvio && previo.includes('"' + idEnvio + '"')) {
    const fila = previo.split(/\r?\n/).find((l) => l.includes('"' + idEnvio + '"')) || "";
    const m = fila.match(/^"([^"]*)","([^"]*)"/);
    return json(res, 200, { ok: true, folio: m ? m[1] : "?", recibido: m ? m[2] : new Date().toISOString(), duplicado: true });
  }
  const ahora = new Date(), anio = ahora.getFullYear();
  const n = (previo.match(new RegExp('^"ARCO-' + anio + '-', "gm")) || []).length + 1;
  const folio = "ARCO-" + anio + "-" + String(n).padStart(4, "0");
  await agregarFila(ARCO_FILE, ARCO_COLS, [folio, ahora.toISOString(), "Nueva", nombre, calidad, calidad === "Representante" ? titular : "", correo, d.telefono, derechos.join(", "), derechos.includes("Acceso") && d.accesoTotal === true ? "Sí" : "", descripcion, d.idioma, d.origen, d.avisoVersion, sumarHabiles(ahora, 20).toISOString(), idEnvio]);
  return json(res, 200, { ok: true, folio, recibido: ahora.toISOString(), aviso: "omitido" });
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    if (admin && await admin.rutaAdmin(req, res, url)) return;
    if (url.pathname === "/api/solicitud") {
      if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
      return await guardarSolicitud(req, res);
    }
    let p = decodeURIComponent(url.pathname);
    if (p.endsWith("/")) p += "index.html";
    // la bitácora y este servidor nunca se sirven como archivos del sitio
    if (/^\/(bitacora|serve\.mjs|admin|publicar|vercel|dist)/i.test(p)) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404"); return; }
    const file = normalize(join(root, p));
    if (!file.startsWith(root)) { res.writeHead(403).end("403"); return; }
    let buf = await readFile(file);
    // con ?admin (y solo desde esta computadora) se le agrega el panel de administración a la página
    if (admin && url.searchParams.has("admin") && admin.esLocal(req) && /(^|[\\/])index\.html$/.test(file)) buf = Buffer.from(admin.inyectarPanel(buf.toString("utf8")), "utf8");
    res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" }).end(buf);
  } catch {
    if (!res.headersSent) res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404");
  }
}).listen(port, () => console.log(`Sitio DoneWare en http://localhost:${port}\nBitácora local: ${LOG_FILE}`));
