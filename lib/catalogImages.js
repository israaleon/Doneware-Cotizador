// lib/catalogImages.js — imágenes opcionales del catálogo sobre Storage privado (bucket catalog_images). Solo navegador (usa canvas).
// Los archivos son inmutables: cada subida usa una ruta nueva (upsert:false) y la app nunca los sobrescribe ni los borra.
import { supabase } from './supabaseClient'
import { IMAGE_BUCKET, IMAGE_MAX_BYTES, IMAGE_MAX_SIDE, IMAGE_ERRORS, sniffImageType, isImagePath, buildImagePath } from './imageRules'

function drawToCanvas(bitmap, maxSide, background) {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')
  if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height) }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas
}
const toBlob = (canvas, type) => new Promise((resolve) => canvas.toBlob(resolve, type, 0.86))
// imageOrientation 'from-image': una foto de celular queda derecha (se aplica su orientación antes de quitar los metadatos).
const decode = (blob) => createImageBitmap(blob, { imageOrientation: 'from-image' })

// Comprueba el archivo elegido y lo deja listo para subir: tipo real (por sus bytes), tamaño, que se pueda leer, y reducido a IMAGE_MAX_SIDE conservando la proporción.
// Al volver a codificarlo se descartan sus metadatos (ubicación, cámara). → { ok:true, blob, type } | { ok:false, message }
export async function prepareImage(file) {
  if (!file) return { ok: false, message: IMAGE_ERRORS.type }
  let type
  try { type = sniffImageType(new Uint8Array(await file.slice(0, 8).arrayBuffer())) } catch { return { ok: false, message: IMAGE_ERRORS.unreadable } }
  if (!type) return { ok: false, message: IMAGE_ERRORS.type }
  if (file.size > IMAGE_MAX_BYTES) return { ok: false, message: IMAGE_ERRORS.size }
  let bitmap
  try { bitmap = await decode(file) } catch { return { ok: false, message: IMAGE_ERRORS.unreadable } }
  try {
    // Si la versión reducida siguiera pesando más que el límite (PNG muy detallado), se reduce un poco más.
    for (let side = IMAGE_MAX_SIDE; side >= 300; side = Math.round(side * 0.8)) {
      const blob = await toBlob(drawToCanvas(bitmap, side), type)
      if (blob && blob.size <= IMAGE_MAX_BYTES) return { ok: true, blob, type }
    }
    return { ok: false, message: IMAGE_ERRORS.size }
  } catch {
    return { ok: false, message: IMAGE_ERRORS.unreadable }
  } finally {
    bitmap.close?.()
  }
}

export async function uploadCatalogImage(userId, blob, type, client = supabase) {
  if (!userId) return { ok: false, message: IMAGE_ERRORS.upload }
  const path = buildImagePath(userId, type, crypto.randomUUID())
  try {
    const { error } = await client.storage.from(IMAGE_BUCKET).upload(path, blob, { contentType: type, upsert: false })
    if (error) return { ok: false, message: IMAGE_ERRORS.upload }
    return { ok: true, path }
  } catch {
    return { ok: false, message: IMAGE_ERRORS.upload }
  }
}

// Descarga (con la sesión) y recuerda el archivo mientras dure la pestaña: la ruta es inmutable, así que nunca queda desactualizado. Un fallo no se recuerda.
const blobs = new Map()
export function getImageBlob(path) {
  if (!isImagePath(path)) return Promise.resolve(null)
  if (!blobs.has(path)) {
    blobs.set(path, supabase.storage.from(IMAGE_BUCKET).download(path)
      .then(({ data, error }) => (error || !data ? null : data), () => null)
      .then((blob) => { if (!blob) blobs.delete(path); return blob }))
  }
  return blobs.get(path)
}

const urls = new Map()
export async function getImageUrl(path) {
  if (urls.has(path)) return urls.get(path)
  const blob = await getImageBlob(path)
  if (!blob) return null
  if (!urls.has(path)) urls.set(path, URL.createObjectURL(blob))
  return urls.get(path)
}

// Para el PDF: versión pequeña en JPEG sobre fondo blanco (una PNG con transparencia se ve igual que en pantalla y el archivo no engorda).
// → { dataUrl, width, height } o lanza si no se puede cargar o leer.
export async function loadImageForPdf(path) {
  const blob = await getImageBlob(path)
  if (!blob) throw new Error('no se pudo descargar la imagen')
  const bitmap = await decode(blob)
  try {
    const canvas = drawToCanvas(bitmap, 360, '#fff')
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.85), width: canvas.width, height: canvas.height }
  } finally {
    bitmap.close?.()
  }
}
