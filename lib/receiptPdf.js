// lib/receiptPdf.js
// Recibos con datos congelados al contratar (quotes.receipt_format = 1, ver fase-n3c3-recibo-migracion.sql).
//
//   * Los DATOS están fijos desde la contratación (en la fila del recibo y en el archivo de logo que referencia).
//   * El ARCHIVO PDF es inmutable desde su primer almacenamiento CONFIRMADO (register_receipt_pdf). Antes de eso no hay
//     diseño congelado: cada intento lo genera con el código vigente.
//   * Confirmado el PDF, solo se entrega ese archivo: si falta o su huella no coincide hay error, nunca se regenera.
//   * Nunca se entrega una copia que no haya quedado confirmada.
//
// Los recibos anteriores (receipt_format NULL) no pasan por aquí. Este módulo nunca contrata ni crea recibos.
import { supabase } from './supabaseClient'

const BUCKET = 'quote_documents'
const pendingBytes = new Map() // id -> { blob, sha }: un reintento en esta pestaña reutiliza los mismos bytes
const inFlight = new Map() // id -> promesa en curso

export function isFrozenReceipt(rec) {
  return !!rec && rec.status === 'recibo' && rec.receipt_format !== null && rec.receipt_format !== undefined
}

// null (no aplica) · 'confirmado' · 'pendiente' · 'sin_logo' (debía llevar logo y su archivo no estaba al contratar)
export function receiptPdfState(rec) {
  if (!isFrozenReceipt(rec)) return null
  if (rec.receipt_pdf_path) return 'confirmado'
  return rec.receipt_logo && rec.receipt_logo.state === 'unavailable' ? 'sin_logo' : 'pendiente'
}

// La ruta incluye la huella: un intento fallido o un archivo dañado nunca bloquea el siguiente, y nada se sobrescribe.
// La base calcula la misma ruta; aquí solo se usa para subir antes de confirmar.
export function getReceiptPdfPath(receiptId, sha) {
  return `quotes/${receiptId}/receipt/${sha}.pdf`
}

export async function sha256Hex(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

const fail = (code, message) => ({ ok: false, code, message })

async function download(sb, bucket, path) {
  try {
    const { data, error } = await sb.storage.from(bucket).download(path)
    return error || !data ? null : data
  } catch { return null }
}

async function readRow(sb, id) {
  try {
    const { data, error } = await sb.from('quotes').select('*').eq('id', id).maybeSingle()
    return { data, error }
  } catch (error) { return { data: null, error } }
}

// Solo PNG o JPG, decidido por el contenido (no por el tipo que declare el almacén).
async function imageDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  const jpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (!png && !jpg) return null
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${png ? 'image/png' : 'image/jpeg'};base64,${btoa(binary)}`
}

// Fallos del logo sin recuperación desde la app (ausente, ilegible, tamaño o huella distintos, o no estaba al contratar):
// el mismo aviso para todos, sin invitar a reintentar. `code` conserva la causa real.
const LOGO_REVIEW = 'La contratación quedó registrada, pero el PDF del recibo no está disponible. Reintentar la descarga no resolverá este caso; requiere revisión.'
const logoReview = (code) => ({ ok: false, code, message: LOGO_REVIEW, review: true })

// Sin recuperación solo si el almacén dice expresamente que el objeto no existe. Red, sesión, permisos o servidor: pasajero.
async function downloadLogo(sb, bucket, path) {
  try {
    const { data, error } = await sb.storage.from(bucket).download(path)
    if (!error && data) return { blob: data }
    return { blob: null, missing: !!error && (error.code === 'NoSuchKey' || /object not found/i.test(error.message || '')) }
  } catch { return { blob: null, missing: false } }
}

async function deliverConfirmed(sb, path, sha, filename) {
  const blob = await download(sb, BUCKET, path)
  if (!blob) return fail('stored_unavailable', 'No se pudo recuperar el PDF guardado de este recibo. No se generará otro en su lugar. Reintenta; si el problema continúa, hay que revisar el archivo en Storage.')
  if (await sha256Hex(blob) !== sha) return fail('hash_mismatch', 'El PDF guardado de este recibo no coincide con la huella registrada. No se entrega, no se regenera ni se sobrescribe; hay que revisar el archivo en Storage.')
  return { ok: true, blob, filename, receiptPdfPath: path }
}

async function prepare(sb, row, render) {
  const logo = row.receipt_logo || { state: 'unavailable' }
  let dataUrl = null
  if (logo.state === 'stored') {
    // El archivo fijado al contratar. Nunca el logo actual de Ajustes ni otra dirección.
    const { blob, missing } = await downloadLogo(sb, logo.bucket, logo.name)
    if (missing) return { error: logoReview('logo_missing') }
    if (!blob) return { error: fail('logo_load_failed', 'No se pudo cargar el logo fijado para este recibo, así que no se generó el PDF. Reintenta.') }
    if (logo.size && String(blob.size) !== String(logo.size)) return { error: logoReview('logo_changed') }
    dataUrl = await imageDataUrl(blob)
    if (!dataUrl) return { error: logoReview('logo_invalid') }
  } else if (logo.state !== 'none') {
    return { error: logoReview('logo_unavailable') }
  }
  try {
    const blob = await render(row, dataUrl)
    return { blob, sha: await sha256Hex(blob) }
  } catch (e) {
    if (e && e.logoUnreadable) return { error: logoReview('logo_invalid') }
    return { error: fail('render_failed', 'No se pudo generar el PDF del recibo. Reintenta.') }
  }
}

async function run(sb, rec, render) {
  const filename = rec.folio + '.pdf'
  const { data: row, error } = await readRow(sb, rec.id) // estado fresco: otro equipo pudo confirmar ya el PDF
  if (error) return fail('read_failed', 'No se pudo consultar el estado del recibo, así que no se generó nada. Reintenta.')
  if (!row) return fail('not_found', 'Este recibo ya no existe.')
  if (row.receipt_format !== 1) return fail('unknown_format', 'Esta versión de la aplicación no reconoce el formato de este recibo. Recarga la página.')
  if (row.receipt_pdf_path) {
    pendingBytes.delete(row.id)
    return deliverConfirmed(sb, row.receipt_pdf_path, row.receipt_pdf_sha256, filename)
  }

  let prepared = pendingBytes.get(row.id)
  if (!prepared) {
    prepared = await prepare(sb, row, render)
    if (prepared.error) return prepared.error
    pendingBytes.set(row.id, prepared)
  }

  const path = getReceiptPdfPath(row.id, prepared.sha)
  try {
    await sb.storage.from(BUCKET).upload(path, prepared.blob, { contentType: 'application/pdf', upsert: false, cacheControl: '0' })
  } catch { /* la respuesta de la subida no decide: se lee lo que quedó guardado */ }
  const stored = await download(sb, BUCKET, path)
  if (!stored) return fail('upload_failed', 'No se pudo guardar el PDF del recibo, así que no se entrega ninguna copia. Reintenta.')
  if (await sha256Hex(stored) !== prepared.sha) {
    pendingBytes.delete(row.id)
    return fail('upload_mismatch', 'El PDF no quedó guardado completo, así que no se entrega. Reintenta.')
  }

  let registered = null
  let registerError = null
  try {
    const res = await sb.rpc('register_receipt_pdf', { p_receipt_id: row.id, p_sha256: prepared.sha })
    registered = res.data
    registerError = res.error
  } catch (e) { registerError = e }

  if (registerError || !registered || !registered.path || !registered.sha256) {
    // ¿Se confirmó y se perdió la respuesta, o lo confirmó otro equipo? Lo dice la fila.
    const again = await readRow(sb, row.id)
    if (again.data && again.data.receipt_pdf_path) {
      pendingBytes.delete(row.id)
      return deliverConfirmed(sb, again.data.receipt_pdf_path, again.data.receipt_pdf_sha256, filename)
    }
    if (registerError && (registerError.code === 'RC014' || registerError.code === 'RC015')) {
      pendingBytes.delete(row.id)
      return logoReview(registerError.code === 'RC014' ? 'logo_unavailable' : 'logo_changed')
    }
    return fail('register_failed', 'El PDF se subió pero no se pudo confirmar, así que no se entrega. Reintenta.')
  }

  pendingBytes.delete(row.id)
  // Si otra descarga confirmó primero, se entrega SU archivo (el de esta queda sin usar).
  if (registered.sha256 !== prepared.sha) return deliverConfirmed(sb, registered.path, registered.sha256, filename)
  return { ok: true, blob: stored, filename, receiptPdfPath: registered.path }
}

// render(fila, logoDataUrl) -> Blob. Se recibe de lib/pdf.js. deps.supabase solo para pruebas.
export function resolveReceiptPdf(rec, { render, supabase: sb = supabase } = {}) {
  const current = inFlight.get(rec.id)
  if (current) return current
  const job = run(sb, rec, render).finally(() => inFlight.delete(rec.id))
  inFlight.set(rec.id, job)
  return job
}
