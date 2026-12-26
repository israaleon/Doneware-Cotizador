// lib/logoRules.js — N3-K1: reglas PURAS del logo de la empresa (sin Supabase ni DOM). El tipo y la forma se leen de los bytes del archivo,
// no de su extensión ni de lo que diga el navegador.
// Las exclusiones salen de una prueba real con jsPDF (la misma librería del PDF): un PNG de 16 bits no da error pero sale NEGRO, un JPG en CMYK
// sale con los colores alterados y un PNG sin canal alfa con «un color transparente» pierde la transparencia. Por eso no basta con que jsPDF no falle.
import { sniffImageType } from './imageRules'

export const LOGO_MAX_BYTES = 1.5 * 1024 * 1024
export const LOGO_MAX_SIDE = 4000 // un archivo pequeño puede describir una imagen enorme que congela la pantalla al generar el PDF
export const LOGO_ACCEPT = 'image/png,image/jpeg,.png,.jpg,.jpeg'
export const LOGO_HINT = 'PNG o JPG, máximo 1.5 MB.'
export const LOGO_ERRORS = {
  size: 'La imagen pesa más de 1.5 MB. Elige una más ligera.',
  type: 'El archivo no es una imagen PNG o JPG. Elige otro archivo.',
  damaged: 'No se pudo leer la imagen: puede estar dañada o incompleta. Elige otro archivo.',
  side: `La imagen mide más de ${LOGO_MAX_SIDE} píxeles por lado. Reduce su tamaño y vuelve a elegirla.`,
  png16: 'Es un PNG de 16 bits y en el PDF saldría negro. Guárdalo como PNG de 8 bits o como JPG.',
  pngKey: 'Este PNG usa transparencia de un solo color y en el PDF no se vería transparente. Guárdalo como PNG con canal alfa (32 bits) o como JPG.',
  cmyk: 'Es un JPG en CMYK (para imprenta) y en el PDF cambiarían sus colores. Guárdalo en RGB.',
  jpegKind: 'Este tipo de JPG no se puede usar en el PDF. Guárdalo como JPG estándar o como PNG.',
  embed: 'La imagen no se puede incrustar en el PDF. Elige otro archivo.',
}

const be16 = (b, i) => (b[i] << 8) | b[i + 1]
const be32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0

function pngInfo(b) {
  if (b.length < 33 || String.fromCharCode(b[12], b[13], b[14], b[15]) !== 'IHDR') return null
  const info = { width: be32(b, 16), height: be32(b, 20), depth: b[24], colorType: b[25], trns: false, end: false }
  for (let i = 8; i + 12 <= b.length;) {
    const len = be32(b, i)
    const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7])
    if (type === 'tRNS') info.trns = true
    if (type === 'IEND') { info.end = true; break }
    i += 12 + len
  }
  return info
}

function jpegInfo(b) {
  let i = 2
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null
    const marker = b[i + 1]
    if (marker === 0xff) { i += 1; continue }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue }
    const len = be16(b, i + 2)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (i + 10 > b.length) return null
      return { marker, precision: b[i + 4], height: be16(b, i + 5), width: be16(b, i + 7), components: b[i + 9] }
    }
    i += 2 + len
  }
  return null
}

const bad = (code) => ({ ok: false, code, message: LOGO_ERRORS[code] })

// bytes: Uint8Array del archivo completo. → { ok, type, ext, width, height } | { ok:false, code, message }
export function inspectLogoBytes(bytes) {
  if (!bytes || !bytes.length) return bad('damaged')
  if (bytes.length > LOGO_MAX_BYTES) return bad('size')
  const type = sniffImageType(bytes)
  if (!type) return bad('type')
  const info = type === 'image/png' ? pngInfo(bytes) : jpegInfo(bytes)
  if (!info || !info.width || !info.height) return bad('damaged')
  if (type === 'image/png') {
    if (!info.end) return bad('damaged')
    if (info.depth === 16) return bad('png16')
    if ((info.colorType === 0 || info.colorType === 2) && info.trns) return bad('pngKey')
  } else {
    if (info.components === 4) return bad('cmyk')
    if (info.precision !== 8 || ![0xc0, 0xc1, 0xc2].includes(info.marker)) return bad('jpegKind')
  }
  if (info.width > LOGO_MAX_SIDE || info.height > LOGO_MAX_SIDE) return bad('side')
  return { ok: true, type, ext: type === 'image/png' ? 'png' : 'jpg', width: info.width, height: info.height }
}
