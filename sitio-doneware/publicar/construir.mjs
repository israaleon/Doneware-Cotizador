// publicar/construir.mjs — prepara la carpeta que se SUBE a producción (Vercel, GoDaddy…).
// Uso:  node sitio-doneware/publicar/construir.mjs
//
// Copia SOLO los archivos públicos del sitio a  sitio-doneware/vercel/public/  y deja fuera todo lo demás:
//   ✔ index.html, aviso-de-privacidad.html, arco.html, css/, js/, assets/   (el sitio, con los textos e imágenes que guardaste en el panel)
//   ✘ admin/                                (panel de administración: solo existe en tu computadora)
//   ✘ serve.mjs, bitacora/, publicar/, vercel/ (herramientas locales y datos personales)
// Al final comprueba que en el resultado no quede ninguna referencia al panel.
import { cp, rm, mkdir, readFile, writeFile, readdir, stat, copyFile } from "node:fs/promises";
import { join, dirname, resolve, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SALIDA = join(RAIZ, "vercel", "public");
if (!SALIDA.endsWith(join("vercel", "public"))) throw new Error("ruta de salida inesperada: " + SALIDA);

const log = (...a) => console.log(...a);
const fallo = (m) => { console.error("\n✘ " + m); process.exit(1); };

// 1) salida limpia
await rm(SALIDA, { recursive: true, force: true });
await mkdir(SALIDA, { recursive: true });

// 2) lista blanca de lo que se publica
const PAGINAS = ["index.html", "aviso-de-privacidad.html", "arco.html"];   // páginas públicas (las legales enlazan entre sí con .html)
for (const pagina of PAGINAS) await copyFile(join(RAIZ, pagina), join(SALIDA, pagina));
for (const carpeta of ["css", "js", "assets"]) {
  await cp(join(RAIZ, carpeta), join(SALIDA, carpeta), {
    recursive: true,
    filter: (origen) => !/\.md$/i.test(origen) && !origen.endsWith(".gitkeep")
  });
}

// 3) configuración de Vercel junto a la carpeta pública
await copyFile(join(RAIZ, "publicar", "vercel.json"), join(RAIZ, "vercel", "vercel.json"));

// 4) robots.txt y sitemap.xml con el dominio configurado en js/config.js
const config = await readFile(join(RAIZ, "js", "config.js"), "utf8");
const sitio = ((config.match(/site:\s*"([^"]+)"/) || [])[1] || "https://www.donewaresystems.com").replace(/\/$/, "");
await writeFile(join(SALIDA, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${sitio}/sitemap.xml\n`);
await writeFile(join(SALIDA, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${sitio}/</loc><changefreq>monthly</changefreq></url>\n  <url><loc>${sitio}/aviso-de-privacidad</loc><changefreq>yearly</changefreq></url>\n  <url><loc>${sitio}/arco</loc><changefreq>yearly</changefreq></url>\n</urlset>\n`);

// 5) verificación: el panel no debe estar en la salida
const archivos = [];
async function recorrer(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) await recorrer(p); else archivos.push(p);
  }
}
await recorrer(SALIDA);
const problemas = [];
for (const f of archivos) {
  const rel = f.slice(SALIDA.length + 1).split(sep).join("/");
  if (/^admin\//.test(rel) || /serve\.mjs$|\.acceso\.json$|solicitudes\.csv$|\.gs$/.test(rel)) problemas.push("archivo que no debe publicarse: " + rel);
  if ([".html", ".js", ".css"].includes(extname(f))) {
    const t = await readFile(f, "utf8");
    if (/\/admin\/admin\.(js|css)|\/admin\/api|\?admin\b|x-dw-token/.test(t)) problemas.push("referencia al panel de administración en: " + rel);
    // nunca debe publicarse una clave secreta de Supabase (la «anon»/«publishable» sí es pública por diseño)
    if (/sb_secret_|service_role|SUPABASE_SERVICE_ROLE/.test(t)) problemas.push("posible clave secreta de Supabase en: " + rel);
  }
}
// la versión del aviso que se registra con cada cotización debe ser la que muestra la página del aviso
{
  const vConfig = (config.match(/avisoVersion:\s*"([^"]+)"/) || [])[1];
  const htmlAviso = await readFile(join(SALIDA, "aviso-de-privacidad.html"), "utf8");
  const vPagina = (htmlAviso.match(/data-aviso-version>([^<]+)</) || [])[1];
  if (!vConfig || vConfig !== vPagina) problemas.push(`la versión del aviso no coincide: js/config.js (${vConfig}) vs aviso-de-privacidad.html (${vPagina})`);
}
if (problemas.length) fallo("La carpeta NO está lista para publicar:\n  - " + problemas.join("\n  - "));

// 6) avisos útiles
const avisos = [];
if (!/formEndpoint:\s*"https?:\/\//.test(config)) avisos.push("formEndpoint está vacío en js/config.js: el formulario NO guardará solicitudes en producción.");
if (/whatsapp:\s*""/.test(config)) avisos.push("whatsapp está vacío en js/config.js.");
let bytes = 0; for (const f of archivos) bytes += (await stat(f)).size;

log("✔ Sitio construido en: " + SALIDA);
log(`  ${archivos.length} archivos, ${(bytes / 1048576).toFixed(1)} MB. El panel de administración NO está incluido.`);
log("  Dominio en robots/sitemap: " + sitio);
avisos.forEach((a) => log("  ⚠ " + a));
