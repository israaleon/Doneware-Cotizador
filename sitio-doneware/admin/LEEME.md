# Panel de administración (solo en tu computadora)

Sirve para **editar todos los textos (español e inglés) y cambiar las imágenes** del sitio sin tocar código.
**No existe en el sitio publicado**: la carpeta `admin/` nunca se copia a Vercel ni a GoDaddy.

## Cómo entrar
1. Levanta el sitio local: `node sitio-doneware/serve.mjs`
2. Abre <http://localhost:4173/?admin> en tu computadora.
3. La primera vez te pide **crear una contraseña** (mínimo 8 caracteres; se guarda cifrada en `admin/.acceso.json`, que no se sube a git). Las siguientes veces solo la escribes.

Solo funciona desde la misma computadora donde corre el servidor (no desde otro dispositivo de tu red) y las acciones que modifican archivos exigen sesión iniciada.

## Qué puedes hacer
- **Textos:** cada texto del sitio aparece con su versión en español (ES) y en inglés (EN). Lo que escribes se ve al instante en la página. Usa **«Elegir un texto en la página»** y haz clic en cualquier texto para ir directo a su fila, o busca con la lupa. El filtro «Formulario, portafolio y mensajes» lista los textos que no se ven a simple vista (servicios del formulario, fichas del portafolio, errores, mensajes de WhatsApp de los botones).
- **Traducir cambios al inglés:** cuando cambias un texto en español, su versión en inglés queda desactualizada (la fila muestra «EN sin actualizar»). El botón **«Traducir cambios al inglés (N)»** traduce automáticamente todos los textos que cambiaste en español y que aún no tienen su inglés al día. Usa el traductor integrado del navegador si lo tiene (en tu equipo, sin enviar nada) y, si no, el servicio gratuito MyMemory (se envía a ese servicio solo el texto a traducir). No pisa lo que escribiste a mano en inglés, salvo que uses «Retraducir todo lo modificado». Las traducciones automáticas se marcan «EN automático · revisa»: léelas antes de publicar. En títulos con parte de color, el resultado puede necesitar ajuste manual.
- **Imágenes:** en la pestaña *Imágenes* pulsa «Cambiar» sobre la que quieras reemplazar (JPG, PNG, WEBP o SVG; se optimiza sola). «Restaurar» devuelve la original.
- **Guardar:** botón *Guardar cambios* (o Ctrl+S). Se escribe en `js/contenido.js` y `assets/img/uploads/`, con respaldo automático en `admin/respaldos/` (los últimos 30).

## Cosas a tener en cuenta
- Si un texto aparece en varios lugares (por ejemplo «Servicios» en el menú, el pie de página y un título), la fila lo cambia en todos.
- Los títulos con una parte de color llevan `<span class="grad">…</span>`: esa es la parte con color; no quites esas marcas.
- Los datos que llegan por el formulario siempre se guardan en español, aunque cambies los textos.
- Teléfono de WhatsApp, correo, enlaces de redes y la URL del formulario no se editan aquí: están en `js/config.js` y en `index.html`.
- Para llevar los cambios a internet: `node sitio-doneware/publicar/construir.mjs` y luego publica (ver `publicar/LEEME.md`).
- Si olvidas la contraseña: borra `admin/.acceso.json` y crea una nueva.
