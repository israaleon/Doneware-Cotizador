// lib/quoteActions.js — manejadores de la acción principal de una cotización, compartidos por «Mis cotizaciones» y el resumen que se abre desde Inicio.
// Son los que vivían en app/historial/page.js, sin reglas nuevas: descarga del PDF vigente, registro de aceptación y elección de la acción del resumen.
import { supabase } from './supabaseClient'
import { triggerPdfDownload, resolveQuoteDownload } from './pdf'
import { isFrozenReceipt } from './receiptPdf'
import { contractQuoteFlow } from './quoteContracting'
import { defaultRpc, guardedDownload } from './linkManagement'
import { EXPIRED_PDF_BLOCK_MESSAGE } from './quoteValidity'
import { resolveQuoteServiceView } from './quoteServiceView'
import { recordActions } from './historialView'
import { summaryKind } from './quoteSummary'

// Antes de descargar o de preparar un envío se lee la fila VIGENTE: la pantalla puede ser anterior a otra publicación (renovación, otra pestaña u otro equipo).
export async function fetchQuoteRow(id) {
  try {
    const { data, error } = await supabase.from('quotes').select('*').eq('id', id).maybeSingle()
    return error || !data ? null : data
  } catch { return null }
}

// P-TOKEN: antes de descargar el PDF de una versión se consulta (solo lectura, AHORA) el vínculo de ESA versión; si su enlace está revocado, fue
// reemplazado, es desconocido o no se pudo consultar, se explica y se pide confirmación explícita. Nunca crea, regenera ni registra nada.
//   freshRow(listed) → fila vigente o null · onReceiptPath(id, path): el PDF del recibo quedó guardado.
export async function downloadQuoteDocument({ listed, config, freshRow, onReceiptPath, afterContract = false }) {
  const rec = (await freshRow(listed)) || (afterContract ? listed : null)
  if (!rec) { alert(`No se pudo confirmar cuál es la versión vigente de ${listed.folio}; no se descargó nada. Intenta de nuevo.`); return }
  const gd = await guardedDownload({
    rec, rpc: defaultRpc, confirm: (m) => window.confirm(m),
    download: async (r) => {
      const result = await resolveQuoteDownload(r, config)
      if (!result.ok) {
        // Recibo con datos congelados: que quede claro que lo que falló es su PDF, no la contratación.
        // Fallo de logo sin recuperación: el aviso va solo, igual tras contratar que al descargar, y no invita a reintentar.
        if (result.review) alert(result.message)
        else if (afterContract) alert(`La aceptación quedó registrada y el recibo ${r.folio} ya existe. No la registres de nuevo.\n\nSu PDF todavía no está listo: ${result.message}\n\nReinténtalo con «Descargar PDF» en ese recibo.`)
        else alert(isFrozenReceipt(r) ? `${result.message}\n\nEl recibo ${r.folio} sigue registrado.` : result.message)
        return result
      }
      triggerPdfDownload(result.blob, result.filename)
      // PDF confirmado: se refleja en la lista sin recargarla.
      if (result.receiptPdfPath && onReceiptPath) onReceiptPath(r.id, result.receiptPdfPath)
      return result
    },
  })
  if (gd && gd.status === 'blocked_expired') alert(EXPIRED_PDF_BLOCK_MESSAGE)
}

// Fase 6.6B — contratar es una única operación atómica en DB (contract_quote). El cliente solo asegura el PDF en Storage antes de llamarla;
// nunca reconstruye la transición escribiendo varias tablas desde JS. El camino (revisión 6.7 / legacy 6.6) se decide dentro de
// contractQuoteFlow con la fila FRESCA de la DB: solo se le pasa el id.
//   onSettled(): la operación respondió · reload() / reloadAfterAction(): volver a leer la pantalla · download(recibo, opciones)
export async function registerAcceptance({ quoteId, onSettled, reload, reloadAfterAction, download }) {
  const result = await contractQuoteFlow(quoteId)
  if (onSettled) onSettled()
  if (!result.ok) {
    // Fallo/aborto: la contratación NO se confirmó — el estado anterior permanece intacto en DB, nada que revertir. Si el estado real ya es
    // otro (contratada/cancelada/inexistente) se refresca la pantalla.
    alert(result.message)
    if (result.reload) await reload()
    return
  }
  const data = result.data
  await reloadAfterAction()
  // already_contracted=true (reintento/doble clic detectado por la propia RPC) no trae receipt_folio — no es un error, es el resultado
  // idempotente esperado; no hay nada nuevo que descargar.
  if (!data.already_contracted && data.receipt_folio) {
    const { data: recRow } = await supabase.from('quotes').select('*').eq('folio', data.receipt_folio).single()
    if (recRow) await download(recRow, { afterContract: true }) // primera vez que existe este recibo
    else alert(`La aceptación quedó registrada y se creó el recibo ${data.receipt_folio}, pero no se pudo abrir para preparar su PDF. No la registres de nuevo: descárgalo después desde ese recibo.`)
  }
}

// Acción principal del resumen: la misma de la fila (recordActions), salvo en lo nunca publicado (vigente o vencido), donde se ofrece editar para
// publicarlo, no aceptar ni renovar una publicación que no existe. Los registros antiguos (summaryKind 'legacy') conservan las reglas de la fila.
export function summaryActionFor(row, services, now) {
  const primary = recordActions({ q: row, serviceView: resolveQuoteServiceView(row, services), now }).primary
  if ((primary?.key === 'accept' || primary?.key === 'renew') && summaryKind(row) === 'unpublished') return { key: 'edit', label: 'Editar cotización' }
  return primary
}
