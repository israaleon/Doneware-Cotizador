// lib/imageRules.js — reglas PURAS de las imágenes del catálogo (sin Supabase ni DOM): límites, tipo real del archivo y forma de la ruta privada.
export const IMAGE_BUCKET = 'catalog_images'
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024 // mismo límite que el bucket (fase-n3i-catalogo-migracion.sql)
export const IMAGE_MAX_SIDE = 1200 // lado mayor con el que se guarda (se reduce al subir; nunca se recorta)
export const IMAGE_HINT = 'JPG o PNG, máximo 2 MB.'
export const IMAGE_ACCEPT = 'image/jpeg,image/png,.jpg,.jpeg,.png'
export const IMAGE_ERRORS = {
  type: 'El archivo no es una imagen JPG o PNG. Elige otro archivo.',
  size: 'La imagen pesa más de 2 MB. Elige una más ligera.',
  unreadable: 'No se pudo leer la imagen: puede estar dañada. Elige otro archivo.',
  upload: 'No se pudo subir la imagen. No se guardó ningún cambio: revisa tu conexión e inténtalo de nuevo.',
}

// El tipo se decide por los primeros bytes del archivo, no por su extensión ni por lo que diga el navegador.
export function sniffImageType(bytes) {
  const b = bytes || []
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png'
  return null
}

// Ruta privada: <usuario>/<id único>.<jpg|png>. Cada archivo subido tiene su propia ruta y nunca se sobrescribe ni se borra: por eso una cotización que la guardó
// conserva su imagen aunque en el catálogo se reemplace o se quite.
export const IMAGE_PATH_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/
export const isImagePath = (v) => typeof v === 'string' && IMAGE_PATH_RE.test(v)
export const buildImagePath = (userId, type, id) => `${userId}/${id}.${type === 'image/png' ? 'png' : 'jpg'}`
