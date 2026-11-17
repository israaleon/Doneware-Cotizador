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

  /* SOLICITUDES ARCO → base de datos Supabase de Donnie (módulo «Solicitudes ARCO»). Estos dos valores son PÚBLICOS por diseño (la clave «anon»
     solo puede ejecutar la función arco_submit; ninguna tabla es legible con ella). NUNCA pongas aquí una clave secreta (la de servicio). */
  supabaseUrl: "https://kmaurvadlrkqvzbsjktl.supabase.co",
  supabaseAnonKey: "sb_publishable_JH09QFs9a_nLWe6zHx9Alw_s0WZb8a_",

  /* Versión del aviso de privacidad vigente. Debe coincidir con la que muestra aviso-de-privacidad.html (construir.mjs lo comprueba).
     Se registra junto a cada solicitud de cotización como evidencia de qué aviso se mostró al enviarla. */
  avisoVersion: "1.2",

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

  /* Mismas plantillas cuando el cliente usa la página en inglés (botón EN). */
  plantillasWhatsAppEn: {
    empresa:     "Hello DoneWare Systems, my name is {nombre}. I visited your website and I am interested in {servicio} for my company. {proyecto} My details are: {empresa}, {telefono} and {correo}.",
    gobierno:    "Hello DoneWare Systems, my name is {nombre}. I visited your website and I am interested in {servicio} for my agency or institution. {proyecto} My details are: {empresa}, {telefono} and {correo}.",
    residencial: "Hello DoneWare Systems, my name is {nombre}. I visited your website and I am interested in {servicio}. {proyecto} My details are: {empresa}, {telefono} and {correo}."
  },
  proyectoPorDefectoEn: "I would like more information and a quote.",

  /* Sitio */
  site: "https://www.donewaresystems.com"
};
