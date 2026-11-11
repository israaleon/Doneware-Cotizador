/* js/config.js — datos de contacto y destino del formulario.
   Se carga antes de main.js. Nada de esto es secreto: se ve en el navegador. */
window.DONEWARE_CONFIG = {
  /* WhatsApp de DoneWare (formato internacional, solo dígitos). Todos los vínculos de WhatsApp del sitio usan este número. */
  whatsapp: "5214381628403",

  /* Correo público (se muestra en Contacto). */
  email: "donewarecontacto@gmail.com",

  /* BITÁCORA EN DRIVE — URL de la aplicación web de Google Apps Script (termina en /exec).
     Guarda cada solicitud como una fila en una hoja de Google Sheets dentro del Drive de donewarecontacto@gmail.com.
     Pasos: bitacora/LEEME.md. Mientras esté vacío, el sitio publicado NO puede guardar solicitudes. */
  formEndpoint: "https://script.google.com/macros/s/AKfycbyrp67o4uu7gXFDGXSx6wuie-QCKj5z1_Wl1xooALRda6NoWsTmG4H1vy0G3XSqoz62/exec",

  /* Solo para trabajar en local (node sitio-doneware/serve.mjs): se usa únicamente si formEndpoint está vacío
     y la página se abre desde localhost; guarda en bitacora/registros/solicitudes.csv. */
  formEndpointLocal: "/api/solicitud",

  /* Fotos del Portafolio (generadas con IA): cámbialo a true cuando copies las fotos a assets/img/portafolio/ (ver LEEME.md de esa carpeta).
     En false se muestran las ilustraciones de respaldo y no se hacen peticiones de imágenes que aún no existen. */
  fotosPortafolio: true,

  /* Mensajes de WhatsApp del botón «Enviar también por WhatsApp», uno por tipo de cliente.
     Marcadores disponibles: {nombre} {servicio} {proyecto} {empresa} {telefono} {correo}
     {proyecto} = lo que el cliente escribió en «Cuéntanos de tu proyecto»; si lo dejó vacío se usa proyectoPorDefecto. */
  plantillasWhatsApp: {
    empresa:     "Hola DoneWare Systems, soy {nombre}. Visité tu sitio web y me interesa {servicio} para mi empresa. {proyecto} Mis datos son: {empresa}, {telefono} y {correo}.",
    gobierno:    "Hola DoneWare Systems, soy {nombre}. Visité tu sitio web y me interesa {servicio} para mi dependencia o institución. {proyecto} Mis datos son: {empresa}, {telefono} y {correo}.",
    residencial: "Hola DoneWare Systems, soy {nombre}. Visité tu sitio web y me interesa {servicio}. {proyecto} Mis datos son: {empresa}, {telefono} y {correo}."
  },
  proyectoPorDefecto: "Quiero más información y recibir una cotización.",

  /* Sitio */
  site: "https://www.donewaresystems.com"
};
