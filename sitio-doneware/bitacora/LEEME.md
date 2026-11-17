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

## Al publicar el sitio
Sube solo `index.html`, `aviso-de-privacidad.html`, `arco.html`, `css/`, `js/` y `assets/` (lo hace `publicar/construir.mjs`). No subas `serve.mjs` ni la carpeta `bitacora/`.

## Qué hace ahora este script (aviso de privacidad 1.2)
**Las solicitudes ARCO ya NO pasan por Google:** se guardan en la base de datos Supabase de Donnie (módulo «Solicitudes ARCO»). Mira `ARCO-DONNIE-LEEME.md` en la raíz del repositorio. Este script hace solo dos cosas:

1. **Cotizaciones** (hoja «Bitácora»): el sitio **lee la respuesta** y solo muestra «recibimos tu solicitud» si el script confirma el registro (`{ok, folio, recibido}`). Si no responde o rechaza el envío, el visitante ve que NO se pudo confirmar y puede reintentar sin duplicar (mismo folio). Se rechaza el envío sin aceptación del aviso y su versión. Columnas al final de la hoja: *Aceptó el aviso de privacidad*, *Versión del aviso*, *Fecha de aceptación*, *Aviso por correo* (un fallo del correo interno NO invalida el registro: queda anotado ahí). Las filas anteriores no tienen esos datos.
2. **Correo de aviso de solicitudes ARCO**: la base de Donnie llama a este script (`accion: "notificar_arco"`) solo para ENVIAR el correo a `CORREO_AVISO` con folio, derechos y fecha límite (nunca nombre, correo ni teléfono). No guarda nada. Es un intento "mejor esfuerzo": la entrega no se confirma a Donnie; la fuente de verdad de las solicitudes es el módulo de Donnie (distintivo del menú y bandeja).

> **Después de cambiar el código del script hay que crear una NUEVA VERSIÓN de la implementación** (Implementar → Administrar implementaciones → editar → Nueva versión). La URL `/exec` no cambia.
> Las pruebas en `localhost` usan SIEMPRE el servidor local (`/api/solicitud`, archivos en `bitacora/registros/`), nunca el script ni la base de producción.

### Revisión programada de cotizaciones (opcional, una sola vez)
En el editor de Apps Script ejecuta **instalarRevisionDiaria** (autoriza el permiso de activadores). Cada día a las ~8:00 recibirás un correo (solo si hay algo) con las cotizaciones que ya cumplieron los 24 meses de conservación. **Solo avisa; no borra nada.** El plazo (`MESES_CONSERVACION_COTIZACIONES`) es decisión del responsable, no de ley. Los vencimientos y la retención de las solicitudes ARCO se atienden en Donnie.

## Hoja «ARCO» antigua
La pestaña «ARCO» del libro ya no se usa (no tenía solicitudes reales). Puedes borrarla.

## Procedimiento manual de conservación de cotizaciones (el borrado NO es automático)
Cada mes (o cuando llegue el aviso de la revisión diaria): en «Bitácora» busca filas con más de 24 meses sin contacto ni contrato y elimínalas o anonimiza nombre/teléfono/correo. Si cambias el plazo, actualiza también el aviso de privacidad (sección 7) y súbele la versión en `js/config.js` y en `aviso-de-privacidad.html`.

## En local (para probar)
Con `node sitio-doneware/serve.mjs` las solicitudes se guardan en `bitacora/registros/solicitudes.csv` y `arco.csv` (ábrelos con Excel; están excluidos de git porque contienen datos personales). El servidor local aplica las mismas validaciones y responde igual que el script de cotizaciones y la función de Supabase.
