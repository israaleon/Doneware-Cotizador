# Publicar el sitio

El sitio es estático (HTML, CSS y JS). Primero se **construye** una carpeta limpia y luego se sube.

```
node sitio-doneware/publicar/construir.mjs
```
Crea `sitio-doneware/vercel/public/` con solo lo necesario (`index.html`, `aviso-de-privacidad.html`, `arco.html`, `css/`, `js/`, `assets/`, `robots.txt`, `sitemap.xml`) y **comprueba que no quede nada del panel de administración**. Si encuentra algo que no debe publicarse, se detiene con un error.

## Vercel (producción)
```
node sitio-doneware/publicar/desplegar-vercel.mjs
```
Construye, inicia sesión (la primera vez), enlaza el proyecto `doneware-sitio` y publica en producción.
Usa una configuración de Vercel **aislada** (`~/.vercel-doneware`): la cuenta de este sitio no se mezcla con la de Donnie.
La configuración de Vercel (`vercel.json`) está en `publicar/vercel.json` y se copia a `vercel/`.

Cuando tengas el dominio, en Vercel: *Project → Settings → Domains → Add* y apunta el DNS donde está registrado el dominio.

## GoDaddy (hosting compartido, más adelante)
1. `node sitio-doneware/publicar/construir.mjs`
2. Sube **el contenido** de `sitio-doneware/vercel/public/` (no la carpeta `public` en sí) a `public_html/` del dominio, con el Administrador de archivos de cPanel o por FTP.
3. Activa el SSL gratuito (AutoSSL / Let's Encrypt) desde cPanel y fuerza HTTPS.

Antes de publicar donde sea, revisa `js/config.js`: `whatsapp`, `email` y `formEndpoint` (URL del script de Drive; sin ella el formulario no guarda solicitudes).

## Qué NO se publica nunca
`admin/` (panel y contraseña), `serve.mjs`, `bitacora/` (script, registros con datos personales), `publicar/`, `vercel/` (salvo `vercel/public/`) y cualquier `LEEME.md`.
