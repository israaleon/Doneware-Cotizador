# Fotos del portafolio (generadas con IA)

El sitio busca aquí las fotos de cada proyecto del Portafolio. **No requiere cambiar código**: al copiar los archivos
con estos nombres, la tarjeta usa la foto 1 como portada y, al abrirla, el detalle rota solo las fotos que existan.
Si falta alguna, se muestra la ilustración de respaldo.

Estado: las 6 tarjetas ya tienen sus 3 fotos y `fotosPortafolio` está en `true`.

- Formato: JPG de 1200 px de ancho (se usan 4:3; el sitio las recorta a 3:2 en el detalle), idealmente menos de 250 KB cada una.
- Después de copiar fotos nuevas, `fotosPortafolio` debe estar en `true` en `js/config.js` (en `false` el sitio no las busca).
- Nombres: `<clave>-1.jpg`, `<clave>-2.jpg`, `<clave>-3.jpg` (la 1 es la portada). Para usar más de 3 por proyecto,
  sube `FOTOS_MAX` en `js/main.js`.

| Tarjeta | Clave | Prompt base (cámbialo a tu gusto) |
|---|---|---|
| Videovigilancia para planta industrial | `cctv-planta` | Fotografía realista de una planta industrial moderna en México con cámaras de seguridad IP en postes y techos, muro de monitores de videovigilancia en un cuarto de control, luz natural, calidad de revista |
| Control de acceso en oficinas públicas | `accesos-gobierno` | Fotografía realista del lobby de un edificio de gobierno con torniquetes y lector biométrico de huella y tarjeta, personal de seguridad, iluminación limpia |
| Póliza de soporte y red para corporativo | `soporte-corporativo` | Fotografía realista de un técnico de TI en un cuarto de telecomunicaciones con rack de red ordenado, cableado estructurado etiquetado, switches con luces, oficina corporativa al fondo |
| Sitio corporativo con cotizador en línea | `sitio-corporativo` | Fotografía realista de un escritorio con laptop y monitor mostrando un sitio web corporativo moderno (pantalla legible pero sin marcas reales), equipo de diseño trabajando, luz cálida |
| App para seguimiento de servicios | `app-servicios` | Fotografía realista de una persona usando un smartphone con una aplicación móvil de seguimiento de servicios (interfaz genérica, sin marcas), oficina moderna, enfoque en la pantalla |
| Cámaras y alarma para casa habitación | `cctv-residencial` | Fotografía realista de una casa residencial en un fraccionamiento de México con cámaras de seguridad discretas en la fachada, panel de alarma interior y celular mostrando vista en vivo |

Sugerencia de variantes para las 4 fotos de cada proyecto: **1** plano general, **2** detalle del equipo, **3** el equipo de DoneWare trabajando / instalando, **4** el resultado o la vista del usuario final.

Evita logotipos y texto en las imágenes.
