# Solicitudes ARCO: sitio DoneWare → base de Donnie (Supabase)

**Estado: PREPARADO Y PROBADO EN LOCAL. NADA aplicado en Supabase, NADA desplegado, NADA publicado, nada con commit.**
No es una certificación de cumplimiento legal; el texto legal debe revisarlo un abogado.

## Cómo funciona

```
Sitio DoneWare (arco.html)                     Donnie (Next.js, /arco)
   │  POST /rest/v1/rpc/arco_submit                 ▲ lee con la sesión del equipo (RLS)
   │  (clave PÚBLICA «publishable»)                 │ y cambia datos SOLO con funciones arco_*
   ▼                                                │
 Supabase (proyecto de Donnie) ── tablas arco_* ────┘
   │  trigger AFTER INSERT → pg_net (aviso SIN datos personales)
   ▼
 Apps Script de Google  →  correo a donewarecontacto@gmail.com  (folio, derechos, fecha límite, enlace a Donnie)
```

* **El sitio** manda la solicitud directo a Supabase. Solo puede ejecutar `arco_submit`: ninguna tabla es legible con esa clave.
* **La base** valida (igual que antes), asigna el **folio** (`ARCO-AAAA-NNNN`) y la **fecha de recepción**, calcula la **fecha límite** (20 días hábiles), evita duplicados (`idEnvio`) y limita la frecuencia (5 por correo por hora, 30 en total cada 10 min).
* **Donnie** tiene el módulo **Solicitudes ARCO** (menú *Gestión interna*): bandeja con filtros, estatus, tipo de solicitud (derechos), vencimientos, responsable y detalle con bitácora. Todo cambio pasa por funciones `arco_*` que validan y dejan bitácora.
* **Notificación en Donnie:** distintivo rojo en el menú con las solicitudes que requieren atención (nuevas o vencidas, asignadas a quien consulta o sin asignar), aviso en la bandeja y estatus por color. Se actualiza al entrar y cada minuto.
* **Notificación por correo:** se mantiene con el Apps Script de Google (cuenta donewarecontacto), que ahora **solo envía el correo**. La base lo llama en segundo plano; es de mejor esfuerzo (no se confirma la entrega) y **la solicitud queda registrada aunque el correo falle**. La bitácora de cada solicitud dice si el aviso se solicitó. No lleva nombre, correo ni teléfono.
* **Cotizaciones** siguen en la hoja de Google (no se migraron; no se pidió).

## Archivos

| Archivo | Qué es |
|---|---|
| `fase-arco-migracion.sql` | Crea 5 tablas `arco_*`, 17 funciones y 1 trigger. Solo crea objetos nuevos. |
| `fase-arco-verificacion.sql` | Consultas de SOLO LECTURA: antes (A) y después (C) de migrar. |
| `fase-arco-reversa.sql` | Elimina todo lo anterior. Se detiene si ya hay solicitudes (exige confirmación explícita). |
| `fase-arco-correo-migracion.sql` / `-reversa.sql` | Migración 2: registrar en la bitácora los correos enviados desde Donnie. |
| `lib/arcoMailTemplates.js`, `lib/arcoReplyHandler.js`, `app/api/arco/send-reply/route.js` | Plantillas, lógica del servidor y ruta de envío. |
| `lib/arcoRequests.js`, `lib/arcoApi.js` | Lógica pura (etiquetas, plazos, filtros, mensajes) y acceso a datos. |
| `app/arco/` (`page.js`, `[id]/page.js`, `layout.js`, `arco.css`) | Pantallas del módulo. |
| `lib/donnieNav.js`, `components/Sidebar.js` | Entrada «Solicitudes ARCO» en el menú y distintivo. *(Sidebar.js ya tenía cambios tuyos sin commit de la ronda N3-C.2: al hacer commit, sepáralos.)* |
| `sitio-doneware/js/legal.js`, `js/config.js` | El formulario ARCO envía a Supabase; `config.js` lleva la URL y la clave PÚBLICA del proyecto. |
| `sitio-doneware/aviso-de-privacidad.html` | Versión 1.2: Supabase como proveedor de las solicitudes ARCO. |
| `sitio-doneware/bitacora/google-apps-script.gs` | Ya no guarda ARCO; añade `notificar_arco` (solo correo). |

## ORDEN DE DESPLIEGUE (importa)

> Estas instrucciones son para cuando **tú decidas** aplicarlo. Yo no he tocado Supabase, Vercel ni Google.

1. **Verificación previa** (solo lectura): ejecuta la sección **A** de `fase-arco-verificacion.sql` en el SQL Editor de Supabase. Esperado: 0 objetos `arco_*`. Anota si `pg_net` aparece (A.3).
2. **(Opcional pero necesario para el correo)** Si A.3 no mostró `pg_net`: *Database → Extensions → pg_net → Enable*.
3. **Migración:** pega y ejecuta `fase-arco-migracion.sql` completo. Luego ejecuta la sección **C** de la verificación y compara con lo esperado (5 tablas con RLS; solo `authenticated` con SELECT en 2 tablas; `arco_submit` ejecutable por `anon`; 17 funciones; 1 trigger).
4. **Configuración** (una vez, SQL Editor):
   ```sql
   UPDATE public.arco_settings
      SET app_url    = 'https://TU-DOMINIO-DE-DONNIE',          -- sin «/» final (el de Vercel de Donnie)
          notify_url = 'https://script.google.com/macros/s/…/exec' -- la misma URL /exec que está en sitio-doneware/js/config.js (formEndpoint)
    WHERE id = 1;
   -- Festivos oficiales (no cuentan como días hábiles). Ejemplo:
   -- INSERT INTO public.arco_non_working_days (day, note) VALUES ('2026-12-25','Navidad') ON CONFLICT DO NOTHING;
   ```
   El responsable por defecto de las solicitudes nuevas se elige después en Donnie (pantalla Solicitudes ARCO, al final).
5. **Apps Script:** pega el nuevo `google-apps-script.gs` en el proyecto de donewarecontacto y crea una **NUEVA VERSIÓN** de la implementación (la URL no cambia).
6. **Donnie:** haz commit **solo** de los archivos de Donnie listados arriba (`app/arco/`, `lib/arco*.js`, `lib/donnieNav.js`, SQL y esta guía; en `components/Sidebar.js` solo mi cambio del distintivo, no tu trabajo N3-C.2) y súbelos. **Ojo:** un push a `main` despliega a Producción en Vercel (no hay Preview aislado). Si se despliega antes del paso 3, el módulo mostrará «No se pudieron cargar las solicitudes» y el distintivo no aparecerá (las tablas y funciones aún no existen); no rompe el resto de Donnie.
7. **Publica el sitio** (`node sitio-doneware/publicar/desplegar-vercel.mjs`) **después** de los pasos 3 y 6. Si el sitio se publica antes del paso 3, el formulario ARCO mostrará «no se pudo registrar» (no pierde datos: no muestra éxito falso).
8. **Prueba real controlada** (con tu autorización): envía UNA solicitud desde el sitio con datos tuyos, confírmala en Donnie y en el correo, ciérrala y elimina sus datos personales con «Eliminar datos personales».

## Responder al solicitante desde Donnie (migración 2 + clave compartida)

En el detalle de cada solicitud hay un panel **«Responder al solicitante por correo»**: eliges una plantilla (pedir identificación, avisar ampliación, responder total / parcial / no procede, mensaje libre; en español o inglés según el idioma del solicitante), editas el texto y envías. Cada envío (o intento fallido) queda en la bitácora con quién, asunto y cuerpo.

```
Donnie (navegador) ──POST /api/arco/send-reply (sesión)──▶ servidor de Donnie ──POST + clave compartida──▶ Apps Script ──▶ correo desde donewarecontacto@gmail.com
                                                         └── arco_log_email (con tu sesión) ──▶ bitácora
```

* **Destinatario y asunto los fija el servidor** (correo guardado en la solicitud; asunto «ARCO <folio> — …»). El navegador solo manda el texto.
* **Clave compartida:** `ARCO_MAIL_KEY` (servidor de Donnie, en `.env.local`) = propiedad `CLAVE_DONNIE` del Apps Script. Sin ella el script NO envía nada: así nadie que conozca su URL puede usarlo para mandar correos. El script además exige que el asunto empiece con «ARCO <folio>» y limita el cuerpo a 6000 caracteres.
* **Sin duplicados:** un mismo `idEnvio` no se envía dos veces (el script lo recuerda 6 h): reintentar tras un fallo de red es seguro.
* **Sin adjuntos:** para Acceso, pega los datos en el mensaje.
* **Plantillas con [[espacios]]:** Donnie no deja enviar mientras queden sin completar.
* **Retención:** al «Eliminar datos personales» también se borra el texto de los correos (queda el evento).

### Estado en TU Supabase / Google (aplicado el 2026-11-16)
* Migración 2 (`fase-arco-correo-migracion.sql`) **aplicada** y verificada (función `arco_log_email`, evento `correo`).
* Apps Script **versión 6** publicada (16-nov-2026) con la acción `responder_arco`; propiedad `CLAVE_DONNIE` guardada. Desde la v6 responde **dentro del hilo de Gmail** del folio con ese solicitante (busca `ARCO <folio>`; si no hay hilo o falta permiso, manda un correo nuevo). Requiere el permiso de Gmail (se concedió ejecutando `autorizarGmail` una vez).
* El envío desde Donnie valida la sesión y lee la solicitud con la sesión del usuario (sin `service_role`).
* `.env.local` de Donnie tiene `ARCO_MAIL_URL` y `ARCO_MAIL_KEY`.

### Falta para producción (Vercel)
Agrega en Vercel → Settings → Environment Variables (Production) las MISMAS dos variables que están en `.env.local`: `ARCO_MAIL_URL` y `ARCO_MAIL_KEY`. Sin ellas, el botón «Enviar correo» en producción responde «El envío de correo aún no está configurado». Y cambia `arco_settings.app_url` al dominio real de Donnie.

## Reversa

* Donnie / sitio: revertir el commit correspondiente.
* Base: `fase-arco-reversa.sql` (exporta antes las solicitudes si ya hay; ver instrucciones dentro del archivo).
* Apps Script: volver a la versión anterior del despliegue.

## Lo que SÍ se probó (todo en local)

* **SQL en PGlite** (Postgres local con réplica mínima de Supabase): 106 pruebas: permisos (anon solo `arco_submit`), RLS, validaciones, folios, duplicados, límites de frecuencia, días hábiles con festivos, aviso (con `pg_net` simulado: presente, ausente y fallando), ampliación única, respuesta, anonimización, distintivo, restricciones CHECK, reversa e idempotencia.
* **Apps Script** en un simulador de Sheets/Gmail: 23 pruebas (cotizaciones, evidencia de consentimiento, aviso ARCO sin datos personales, fallo de correo, revisión diaria).
* **Pantallas de Donnie** contra una réplica local de la API que ejecuta el SQL real: bandeja, filtros, distintivo, detalle y todas las acciones (asignar, estatus, identidad, nota, ampliar, responder, anonimizar); también en pantalla móvil.
* **Sitio → API entre orígenes** (con preflight CORS): envío correcto, clave errónea, servidor caído, doble clic, reintento.
* ESLint limpio en los archivos nuevos.

## Lo que NO se probó (pendiente de tu entorno real)

* Nada contra el Supabase real: ni la migración, ni `pg_net` real, ni la clave `publishable` real, ni el login real de Donnie con estas pantallas.
* Que el Apps Script reciba la llamada de `pg_net` (la respuesta 302 de Google; la ejecución ocurre antes de la redirección, pero no se ha visto).
* `next build` completo (solo `next dev` y lint).

## Límites y decisiones a confirmar

1. **Correo = mejor esfuerzo.** Si Google o `pg_net` fallan, no hay correo, pero la solicitud y el distintivo en Donnie sí. Si quieres garantía de entrega, habría que usar un servicio de correo transaccional (Resend ya es dependencia del proyecto pero no se usa) con su clave y dominio verificado.
2. **Quién atiende:** hoy se asigna por «responsable por defecto» (configurable) o queda sin asignar (lo ve todo el equipo). No hay roles: todos los usuarios de Donnie ven y gestionan las solicitudes (modelo de acceso compartido ya confirmado para el resto de Donnie).
3. **Días hábiles:** sin festivos hasta que los cargues en `arco_non_working_days`. En pantalla se rotulan días **naturales** restantes; la fecha límite sí es de días hábiles.
4. **Retención:** el botón «Eliminar datos personales» es manual (solo en solicitudes cerradas). Los 24 meses del aviso son decisión del responsable, no de ley.
5. **Spam:** la clave pública permite llamar a `arco_submit`; los límites de frecuencia reducen el abuso pero no lo eliminan (un ataque con muchos correos distintos puede llenar hasta 30 solicitudes cada 10 minutos).
6. **Proveedores:** ahora Supabase trata los datos de ARCO (ya en el aviso 1.2). Región del proyecto: verifica en Supabase si es fuera de México (el aviso dice «puede procesar datos fuera de México»).
