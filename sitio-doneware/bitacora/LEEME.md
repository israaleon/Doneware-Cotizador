# Bitácora de solicitudes del sitio

Cada vez que alguien pulsa **Enviar solicitud**, el sitio manda sus datos a la dirección de `formEndpoint` (archivo `js/config.js`).

## En el sitio publicado — Google Drive (gratis, sin servidor)
Las solicitudes se guardan como filas de una hoja de Google Sheets en el **Drive de donewarecontacto@gmail.com**.
Debes hacerlo tú, con esa cuenta, porque Google pide tu sesión para autorizar el script:

1. Inicia sesión en Google con **donewarecontacto@gmail.com** y abre <https://script.google.com> → **Nuevo proyecto**.
2. Borra el código de ejemplo y pega todo el contenido de `google-apps-script.gs`.
3. (Opcional) En `CORREO_AVISO` está tu correo para recibir un aviso por cada solicitud; ponlo en `""` si no lo quieres.
4. Arriba, en el selector de funciones elige **configurar** y pulsa **▶ Ejecutar**. Google pedirá permisos
   (Drive/Sheets y envío de correo): acéptalos. Esto crea en tu Drive la hoja **«Bitácora de solicitudes DoneWare»**;
   la dirección aparece en el registro de ejecución.
5. **Implementar → Nueva implementación → Aplicación web**:
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier persona**
   - Copia la URL que termina en `/exec`.
6. Pégala en `formEndpoint` dentro de `js/config.js` (o mándamela y la pongo yo).
7. Prueba enviando el formulario: aparecerá una fila nueva con estatus **Nuevo** en la hoja «Bitácora».
   Cambia el estatus (Contactado, Cotizado, Ganado, Perdido) y usa «Notas de seguimiento» para tu seguimiento manual.

Notas:
- Si cambias el código del script, crea una **nueva versión** de la implementación para que surta efecto.
- La URL `/exec` es pública: cualquiera que la conozca podría enviar filas. El script ignora envíos incompletos y bots simples, pero no es un anti-spam completo.
- Mientras `formEndpoint` esté vacío, el sitio publicado **no guarda** las solicitudes (el visitante ve un aviso y puede enviarlas por WhatsApp).

## En local (para probar)
Con `node sitio-doneware/serve.mjs` y `formEndpoint` vacío, las solicitudes se agregan a
`sitio-doneware/bitacora/registros/solicitudes.csv` (ábrelo con Excel). Ese archivo no se sirve en el sitio
y está excluido de git porque contiene datos personales.

## Al publicar el sitio
Sube solo `index.html`, `css/`, `js/` y `assets/`. No subas `serve.mjs` ni la carpeta `bitacora/`.

## Solicitudes de derechos ARCO (página `arco.html`)
El formulario de `arco.html` envía al **mismo** `formEndpoint` con `formulario: "arco"`. El script las guarda en una hoja aparte llamada
**«ARCO»** del mismo libro (se crea sola con la primera solicitud), calcula la fecha límite de respuesta (20 días hábiles, sin contar festivos)
y manda un correo de aviso a `CORREO_AVISO`. En local se guardan en `bitacora/registros/arco.csv`.
**Importante:** después de actualizar `google-apps-script.gs` en el editor de Apps Script hay que crear una **nueva versión** de la implementación
(Implementar → Administrar implementaciones → editar → Nueva versión). Mientras el script publicado sea el anterior, las solicitudes ARCO NO se guardan
(el navegador no puede detectarlo y el visitante vería «recibimos tu solicitud»).
Las identificaciones oficiales NO se piden en el formulario: se solicitan por correo citando el folio.
