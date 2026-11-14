// serve.mjs — servidor estático mínimo para ver el sitio en local (sin dependencias) + bitácora local de solicitudes.
// Uso:  node sitio-doneware/serve.mjs   →  http://localhost:4173
//
// POST /api/solicitud  recibe el formulario y agrega una fila a bitacora/registros/solicitudes.csv (ábrelo con Excel).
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

async function guardarSolicitud(req, res) {
  const ip = req.socket.remoteAddress || "?", now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60000);
  if (recent.length >= 8) return json(res, 429, { ok: false, error: "demasiadas solicitudes" });
  hits.set(ip, [...recent, now]);

  let d;
  try { d = JSON.parse(await readBody(req)); } catch { return json(res, 400, { ok: false, error: "datos no válidos" }); }
  if (d.web) return json(res, 200, { ok: true }); // trampa para bots: se ignora en silencio
  if (d.formulario === "arco") return await guardarArco(d, res);
  const req_ = ["nombre", "empresa", "telefono", "correo", "tipo", "servicio"]; // «mensaje» lo exige el formulario; aquí es opcional por si se relaja
  if (req_.some((k) => !String(d[k] ?? "").trim())) return json(res, 400, { ok: false, error: "faltan campos obligatorios" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(d.correo))) return json(res, 400, { ok: false, error: "correo no válido" });

  await mkdir(LOG_DIR, { recursive: true });
  let existe = true; try { await stat(LOG_FILE); } catch { existe = false; }
  const fila = [d.folio, d.fecha || new Date().toISOString(), "Nuevo", d.nombre, d.empresa, d.telefono, d.correo, d.tipo, d.servicio, d.mensaje, d.origen, ""];
  const texto = (existe ? "" : "﻿" + COLS.map(csvCell).join(",") + "\r\n") + fila.map((v) => csvCell(String(v ?? "").slice(0, 1500))).join(",") + "\r\n";
  await appendFile(LOG_FILE, texto, "utf8");
  return json(res, 200, { ok: true });
}

/* Solicitudes de derechos ARCO (página arco.html) → bitacora/registros/arco.csv */
const ARCO_FILE = join(LOG_DIR, "arco.csv");
const ARCO_COLS = ["Folio", "Fecha", "Estatus", "Nombre", "Correo", "Teléfono", "Derecho", "Descripción", "Idioma", "Origen", "Notas de seguimiento"];
async function guardarArco(d, res) {
  const req_ = ["nombre", "correo", "derecho", "descripcion"];
  if (req_.some((k) => !String(d[k] ?? "").trim())) return json(res, 400, { ok: false, error: "faltan campos obligatorios" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(d.correo))) return json(res, 400, { ok: false, error: "correo no válido" });
  await mkdir(LOG_DIR, { recursive: true });
  let existe = true; try { await stat(ARCO_FILE); } catch { existe = false; }
  const fila = [d.folio, d.fecha || new Date().toISOString(), "Nuevo", d.nombre, d.correo, d.telefono, d.derecho, d.descripcion, d.idioma, d.origen, ""];
  const texto = (existe ? "" : "﻿" + ARCO_COLS.map(csvCell).join(",") + "\r\n") + fila.map((v) => csvCell(String(v ?? "").slice(0, 1500))).join(",") + "\r\n";
  await appendFile(ARCO_FILE, texto, "utf8");
  return json(res, 200, { ok: true });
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
