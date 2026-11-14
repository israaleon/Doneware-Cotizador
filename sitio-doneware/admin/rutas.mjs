// admin/rutas.mjs — servidor del PANEL DE ADMINISTRACIÓN (solo local).
// Lo carga serve.mjs. Esta carpeta NO se publica: el script de construcción (publicar/construir.mjs) solo copia
// index.html, css/, js/ y assets/, así que en Vercel / GoDaddy el panel no existe.
//
// Seguridad:
//  · Solo responde a conexiones desde esta misma computadora (loopback) y con Host localhost / 127.0.0.1.
//  · Pide una contraseña (se crea la primera vez; se guarda con scrypt en admin/.acceso.json, que no se sube a git).
//  · Toda acción que modifica archivos exige el token de sesión (cabecera x-dw-token), así una página web
//    cualquiera no puede escribir en tu sitio aunque la tengas abierta en otra pestaña.
import { readFile, writeFile, mkdir, readdir, copyFile, stat, unlink } from "node:fs/promises";
import { join, extname, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import crypto from "node:crypto";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, "..");
const ACCESO = join(AQUI, ".acceso.json");
const RESPALDOS = join(AQUI, "respaldos");
const CONTENIDO = join(RAIZ, "js", "contenido.js");
const SUBIDAS = join(RAIZ, "assets", "img", "uploads");
const require = createRequire(import.meta.url);
let sharp = null;
try { sharp = require(join(RAIZ, "..", "node_modules", "sharp")); } catch { /* sin sharp: se guardan las imágenes tal cual */ }

const sesiones = new Map();            // token -> expira
const intentos = new Map();            // ip -> [marcas de tiempo de intentos fallidos]
const TIPOS = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

export const esLocal = (req) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress) &&
  /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || "");

export function inyectarPanel(html) {
  const extra = '<link rel="stylesheet" href="/admin/admin.css"><script src="/admin/admin.js"></script>';
  return html.includes("</body>") ? html.replace("</body>", extra + "\n</body>") : html + extra;
}

const json = (res, code, obj) => res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(obj));
const leer = (req, max) => new Promise((ok, mal) => {
  let n = 0; const trozos = [];
  req.on("data", (c) => { n += c.length; if (n > max) { mal(new Error("muy grande")); req.destroy(); } else trozos.push(c); });
  req.on("end", () => ok(Buffer.concat(trozos))); req.on("error", mal);
});

async function credenciales() { try { return JSON.parse(await readFile(ACCESO, "utf8")); } catch { return null; } }
function hash(clave, sal) { return crypto.scryptSync(clave, Buffer.from(sal, "hex"), 64).toString("hex"); }
function nuevaSesion() { const t = crypto.randomBytes(32).toString("hex"); sesiones.set(t, Date.now() + 8 * 3600e3); return t; }
function sesionValida(req) {
  const t = req.headers["x-dw-token"]; const exp = t && sesiones.get(t);
  if (!exp) return false; if (exp < Date.now()) { sesiones.delete(t); return false; } return true;
}
function bloqueado(ip) { const a = (intentos.get(ip) || []).filter((t) => Date.now() - t < 10 * 60e3); intentos.set(ip, a); return a.length >= 5; }

/* ---------- limpieza del contenido que llega del panel ---------- */
function limpiarHtml(s) {
  return String(s).replace(/<!--[\s\S]*?-->/g, "").replace(/<(\/?)([a-zA-Z0-9]+)([^>]*)>/g, (m, cierra, tag, attrs) => {
    tag = tag.toLowerCase();
    if (tag === "span") return cierra ? "</span>" : (/class\s*=\s*["']grad["']/.test(attrs) ? '<span class="grad">' : "<span>");
    if (["b", "strong", "em", "i"].includes(tag)) return "<" + cierra + tag + ">";
    if (tag === "br") return "<br>";
    return "";
  });
}
function mapaTextos(o, html) {
  const sal = {}; let n = 0;
  if (!o || typeof o !== "object") return sal;
  for (const [k, v] of Object.entries(o)) {
    if (typeof k !== "string" || typeof v !== "string" || k.length > 3000 || v.length > 4000 || ++n > 3000) continue;
    const limpio = html ? limpiarHtml(v) : v;
    if (limpio.trim() === "" || limpio === k) continue;           // vacío o igual al original: no hace falta guardarlo
    sal[k] = limpio;
  }
  return sal;
}
// texto -> español usado en la última traducción automática (se conserva tal cual, sin compararlo con la clave)
function mapaAuto(o) {
  const sal = {}; let n = 0;
  if (!o || typeof o !== "object") return sal;
  for (const [k, v] of Object.entries(o)) {
    if (typeof k !== "string" || typeof v !== "string" || k.length > 3000 || v.length > 4000 || ++n > 3000) continue;
    sal[k] = v;
  }
  return sal;
}
async function mapaImagenes(o) {
  const sal = {};
  if (!o || typeof o !== "object") return sal;
  for (const [k, v] of Object.entries(o)) {
    if (!/^assets\/(img|logo)\/[\w./-]+$/.test(k) || k.includes("..")) continue;
    if (!/^assets\/img\/uploads\/[\w.-]+$/.test(v) || v.includes("..")) continue;
    try { await stat(join(RAIZ, v)); sal[k] = v; } catch { /* el archivo ya no existe */ }
  }
  return sal;
}

async function listarImagenes() {
  const salida = [];
  async function rec(dir, rel) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const r = rel + "/" + e.name;
      if (e.isDirectory()) { if (e.name !== "uploads") await rec(join(dir, e.name), r); }
      else if (/\.(svg|png|jpe?g|webp)$/i.test(e.name)) salida.push(r);
    }
  }
  await rec(join(RAIZ, "assets"), "assets");
  return salida.sort();
}

async function guardarImagen(req, res, url) {
  const destino = url.searchParams.get("destino") || "";
  const existentes = await listarImagenes();
  if (!existentes.includes(destino)) return json(res, 400, { ok: false, error: "imagen de destino no válida" });
  const tipo = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp", "image/svg+xml"].includes(tipo)) return json(res, 400, { ok: false, error: "formato no permitido (usa JPG, PNG, WEBP o SVG)" });
  let buf;
  try { buf = await leer(req, 12 * 1024 * 1024); } catch { return json(res, 413, { ok: false, error: "la imagen pesa más de 12 MB" }); }
  await mkdir(SUBIDAS, { recursive: true });
  const base = basename(destino, extname(destino)).replace(/[^\w-]/g, "-").slice(0, 40);
  const marca = Date.now().toString(36);
  let ext, datos = buf;
  if (tipo === "image/svg+xml") {
    ext = ".svg";
    if (/<script|onload\s*=|javascript:/i.test(buf.toString("utf8"))) return json(res, 400, { ok: false, error: "el SVG contiene scripts; usa otro archivo" });
  } else if (sharp) {
    // los logos y PNG conservan transparencia; el resto se guarda como JPG ligero (máx. 1600 px de ancho)
    const conservaAlfa = /^assets\/logo\//.test(destino) || /\.png$/i.test(destino);
    try {
      const img = sharp(buf).rotate().resize({ width: 1600, withoutEnlargement: true });
      if (conservaAlfa) { ext = ".png"; datos = await img.png({ compressionLevel: 9 }).toBuffer(); }
      else { ext = ".jpg"; datos = await img.flatten({ background: "#ffffff" }).jpeg({ quality: 82, mozjpeg: true }).toBuffer(); }
    } catch { return json(res, 400, { ok: false, error: "no se pudo leer la imagen" }); }
  } else { ext = tipo === "image/png" ? ".png" : tipo === "image/webp" ? ".webp" : ".jpg"; }
  const nombre = `${base}-${marca}${ext}`;
  await writeFile(join(SUBIDAS, nombre), datos);
  return json(res, 200, { ok: true, ruta: "assets/img/uploads/" + nombre, bytes: datos.length });
}

/* Traducción automática español -> inglés cuando el navegador no tiene traductor integrado.
   Usa el servicio gratuito MyMemory (sin clave): se envía a ese servicio SOLO el texto que se va a traducir (textos públicos del sitio). */
const entidades = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'" };
const decodificar = (t) => String(t).replace(/&(amp|lt|gt|quot|apos|#39);/g, (m) => entidades[m] || m);
async function traducir(req, res) {
  let d; try { d = JSON.parse((await leer(req, 100 * 1024)).toString("utf8")); } catch { return json(res, 400, { ok: false, error: "datos no válidos" }); }
  const textos = Array.isArray(d.textos) ? d.textos.slice(0, 20) : [];
  if (!textos.length || textos.some((t) => typeof t !== "string" || !t.trim() || t.length > 450)) return json(res, 400, { ok: false, error: "textos no válidos (máx. 450 caracteres cada uno)" });
  const salida = [];
  for (const t of textos) {
    try {
      const r = await fetch("https://api.mymemory.translated.net/get?langpair=es%7Cen&q=" + encodeURIComponent(t), { signal: AbortSignal.timeout(12000) });
      const j = await r.json();
      const en = decodificar(j && j.responseData && j.responseData.translatedText);
      if (!r.ok || !en || /MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID/i.test(en) || (j.responseStatus && Number(j.responseStatus) !== 200)) return json(res, 502, { ok: false, error: "el servicio de traducción no respondió (límite diario o sin conexión)" });
      salida.push(en);
    } catch { return json(res, 502, { ok: false, error: "no se pudo conectar con el servicio de traducción" }); }
  }
  return json(res, 200, { ok: true, textos: salida });
}

async function guardarContenido(req, res) {
  let d; try { d = JSON.parse((await leer(req, 600 * 1024)).toString("utf8")); } catch { return json(res, 400, { ok: false, error: "datos no válidos" }); }
  const limpio = {
    es: mapaTextos(d.es, false), en: mapaTextos(d.en, false),
    html: { es: mapaTextos(d.html && d.html.es, true), en: mapaTextos(d.html && d.html.en, true) },
    images: await mapaImagenes(d.images),
    auto: mapaAuto(d.auto)
  };
  await mkdir(RESPALDOS, { recursive: true });
  try { await copyFile(CONTENIDO, join(RESPALDOS, `contenido-${new Date().toISOString().replace(/[:.]/g, "-")}.js`)); } catch { /* primera vez */ }
  const viejos = (await readdir(RESPALDOS)).filter((f) => f.startsWith("contenido-")).sort();
  for (const f of viejos.slice(0, Math.max(0, viejos.length - 30))) await unlink(join(RESPALDOS, f));
  const cabecera = "/* js/contenido.js — textos e imágenes editados desde el panel de administración local.\n   Lo escribe el panel (no lo edites a mano). Vacío = el sitio muestra los textos originales. */\n";
  await writeFile(CONTENIDO, cabecera + "window.DW_CONTENT = " + JSON.stringify(limpio) + ";\n", "utf8");
  return json(res, 200, { ok: true, textos: Object.keys(limpio.es).length + Object.keys(limpio.en).length + Object.keys(limpio.html.es).length + Object.keys(limpio.html.en).length, imagenes: Object.keys(limpio.images).length });
}

/** Devuelve true si la petición era del panel (y ya se respondió). */
export async function rutaAdmin(req, res, url) {
  if (!url.pathname.startsWith("/admin")) return false;
  if (!esLocal(req)) { res.writeHead(404, { "Content-Type": "text/plain" }).end("404"); return true; }
  const p = url.pathname;

  // archivos del panel
  if (req.method === "GET" && /^\/admin\/(admin\.js|admin\.css)$/.test(p)) {
    const f = basename(p);
    res.writeHead(200, { "Content-Type": TIPOS[extname(f)], "Cache-Control": "no-store" }).end(await readFile(join(AQUI, f)));
    return true;
  }
  if (!p.startsWith("/admin/api/")) { res.writeHead(404).end("404"); return true; }

  const ip = req.socket.remoteAddress || "?";
  try {
    if (p === "/admin/api/estado" && req.method === "GET") return json(res, 200, { configurado: !!(await credenciales()), activo: sesionValida(req) }), true;

    if (p === "/admin/api/clave" && req.method === "POST") {
      if (await credenciales()) return json(res, 409, { ok: false, error: "ya existe una contraseña" }), true;
      const { clave } = JSON.parse((await leer(req, 4096)).toString("utf8") || "{}");
      if (typeof clave !== "string" || clave.length < 8) return json(res, 400, { ok: false, error: "usa al menos 8 caracteres" }), true;
      const sal = crypto.randomBytes(16).toString("hex");
      await writeFile(ACCESO, JSON.stringify({ sal, hash: hash(clave, sal) }), "utf8");
      return json(res, 200, { ok: true, token: nuevaSesion() }), true;
    }

    if (p === "/admin/api/entrar" && req.method === "POST") {
      if (bloqueado(ip)) return json(res, 429, { ok: false, error: "demasiados intentos; espera 10 minutos" }), true;
      const cred = await credenciales();
      const { clave } = JSON.parse((await leer(req, 4096)).toString("utf8") || "{}");
      const ok = cred && typeof clave === "string" && crypto.timingSafeEqual(Buffer.from(hash(clave, cred.sal), "hex"), Buffer.from(cred.hash, "hex"));
      if (!ok) { intentos.get(ip).push(Date.now()); return json(res, 401, { ok: false, error: "contraseña incorrecta" }), true; }
      return json(res, 200, { ok: true, token: nuevaSesion() }), true;
    }

    // a partir de aquí hace falta sesión
    if (!sesionValida(req)) return json(res, 401, { ok: false, error: "sesión no válida" }), true;
    if (p === "/admin/api/salir" && req.method === "POST") { sesiones.delete(req.headers["x-dw-token"]); return json(res, 200, { ok: true }), true; }
    if (p === "/admin/api/imagenes" && req.method === "GET") return json(res, 200, { ok: true, imagenes: await listarImagenes() }), true;
    if (p === "/admin/api/imagen" && req.method === "POST") return await guardarImagen(req, res, url), true;
    if (p === "/admin/api/contenido" && req.method === "POST") return await guardarContenido(req, res), true;
    if (p === "/admin/api/traducir" && req.method === "POST") return await traducir(req, res), true;
    return json(res, 404, { ok: false, error: "no existe" }), true;
  } catch (e) {
    if (!res.headersSent) json(res, 500, { ok: false, error: "error del servidor" });
    return true;
  }
}
