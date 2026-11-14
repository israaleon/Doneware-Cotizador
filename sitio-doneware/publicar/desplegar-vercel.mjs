// publicar/desplegar-vercel.mjs — construye el sitio y lo publica en PRODUCCIÓN en Vercel.
// Uso:  node sitio-doneware/publicar/desplegar-vercel.mjs
//
// · Usa una configuración de Vercel AISLADA (carpeta ~/.vercel-doneware), así que el inicio de sesión de este sitio
//   no toca ni se mezcla con la cuenta de Vercel de otros proyectos (por ejemplo Donnie).
// · La primera vez abre el inicio de sesión de Vercel: entra con la cuenta que quieres usar para ESTE sitio.
// · Publica la carpeta sitio-doneware/vercel/ (solo contiene el sitio construido; el panel de administración no va).
import { spawnSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(RAIZ, "vercel");
const CUENTA = join(os.homedir(), ".vercel-doneware");
const PROYECTO = process.env.VERCEL_PROYECTO || "doneware-sitio";
const win = process.platform === "win32";
const run = (cmd, args, extra = {}) => spawnSync(cmd, args, { stdio: "inherit", shell: win, cwd: DIR, ...extra });
const vercel = (args, extra) => run(win ? "npx.cmd" : "npx", ["--yes", "vercel@latest", ...args, "--global-config", CUENTA], extra);

console.log("1/4 Construyendo el sitio…");
if (run("node", [join(RAIZ, "publicar", "construir.mjs")], { cwd: RAIZ }).status !== 0) process.exit(1);

console.log("\n2/4 Comprobando la sesión de Vercel (configuración aislada: " + CUENTA + ")…");
let quien = spawnSync(win ? "npx.cmd" : "npx", ["--yes", "vercel@latest", "whoami", "--global-config", CUENTA], { cwd: DIR, shell: win, encoding: "utf8" });
if (quien.status !== 0) {
  console.log("Aún no has iniciado sesión. Se abrirá el inicio de sesión de Vercel…");
  if (vercel(["login"]).status !== 0) { console.error("No se completó el inicio de sesión."); process.exit(1); }
  quien = spawnSync(win ? "npx.cmd" : "npx", ["--yes", "vercel@latest", "whoami", "--global-config", CUENTA], { cwd: DIR, shell: win, encoding: "utf8" });
}
console.log("Cuenta de Vercel para este sitio: " + String(quien.stdout || "").trim().split("\n").pop());

console.log("\n3/4 Enlazando el proyecto «" + PROYECTO + "»…");
if (vercel(["link", "--yes", "--project", PROYECTO]).status !== 0) process.exit(1);

console.log("\n4/4 Publicando en producción…");
if (vercel(["deploy", "--prod", "--yes"]).status !== 0) process.exit(1);
console.log("\n✔ Listo. La dirección de producción aparece arriba (https://" + PROYECTO + ".vercel.app o similar).");
