// lib/pdf.js
import { quotePdfFilename } from './quoteRenewalInfo'
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatRate } from './currency'
import { resolveDocumentModel, showsServiceAddress } from './pdfModel'
import { getDict } from './docText'
import { formatMoneyDoc, formatDateEn, formatYmdEn, MissingTranslationError } from './docLang'
import { downloadHistoricalLogo } from './quoteLogo'
import { loadImageForPdf } from './catalogImages'
import { isImagePath } from './imageRules'
import { getQuotePdfPath, uploadQuotePdf, downloadPersistedPdf } from './quotePdfStorage'
import { formatValidUntilForPdf } from './quoteRevision'
import { isFrozenReceipt, resolveReceiptPdf } from './receiptPdf'

const MARGIN_X = 48
const PAGE_RIGHT = 564
// Carta en pt (612x792) con margen de 48pt: el contenido nunca debe pasar de
// aquí. Fase 6.2 — antes de esto no existía ninguna protección de paginación;
// esto es infraestructura nueva, no un cambio de layout: en cualquier
// documento (legacy o especializado) que ya cupiera sin salto de página, el
// resultado es idéntico a 6.1 — solo actúa cuando el contenido es largo.
const PAGE_BOTTOM = 744
const PAGE_TOP_CONTINUATION = 56

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

async function loadImageAsDataUrl(url) {
  const res = await fetch(url)
  const blob = await res.blob()
  return blobToDataUrl(blob)
}

// Fase 6.5 — dispara la descarga de un Blob ya serializado, sin volver a
// construir ni serializar el PDF. Reemplaza a doc.save() en el camino
// moderno para garantizar que el binario descargado por el usuario y el
// subido a Storage sean exactamente el mismo objeto Blob.
export function triggerPdfDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

// Fase 6.4B — prioridad del logo: histórico privado del snapshot -> logo_url
// del MISMO snapshot (o de liveConfig si es legacy, ya resuelto por
// pdfModel.js) -> sin logo. Si existe logo_storage_path pero la descarga
// falla, NUNCA se cae al logo actual de Configuración — solo al logo_url que
// ya venía congelado en este mismo snapshot. Nunca lanza: en el peor caso
// devuelve null y el PDF sigue generándose sin logo.
//
// Fase 6.7C-1: si el llamador pasa `options.logoDataUrl` (aunque sea null),
// ese valor se usa TAL CUAL y no se consulta ninguna fuente viva — así el PDF
// de una revisión publicada usa exactamente los bytes del logo que acompañan
// a su snapshot y nunca mezcla un logo obtenido aparte.
async function resolveLogoDataUrl(model, options) {
  if (options && Object.prototype.hasOwnProperty.call(options, 'logoDataUrl')) {
    return options.logoDataUrl
  }
  if (model.company.logo_storage_path) {
    const blob = await downloadHistoricalLogo(model.company.logo_storage_path)
    if (blob) {
      try { return await blobToDataUrl(blob) } catch (e) { /* seguir al fallback de abajo */ }
    }
  }
  if (model.company.logo_url) {
    try { return await loadImageAsDataUrl(model.company.logo_url) } catch (e) { return null }
  }
  return null
}

// Fase 6.7C-1.1 — comprobación barata y previa (documento descartable de una
// página) de que estos bytes de logo SÍ se pueden incrustar. Lanza si no.
// Permite que la publicación falle antes de subir cualquier archivo; la
// garantía final sigue siendo el modo estricto del PDF real.
export function assertLogoEmbeddable(dataUrl) {
  const fmt = typeof dataUrl === 'string' && dataUrl.indexOf('image/png') > -1 ? 'PNG' : 'JPEG'
  const probe = new jsPDF({ unit: 'pt', format: 'letter' })
  probe.addImage(dataUrl, fmt, 0, 0, 1, 1)
  if (!probe.output().includes('/Subtype /Image')) throw new Error('el PDF de prueba no contiene la imagen')
}

// ---------- Imágenes de los conceptos (solo cotizaciones) ----------
const ITEM_IMG = 42      // lado de la caja de la imagen, en puntos
const ITEM_IMG_GAP = 8

// Carga (una vez por archivo) las imágenes que los conceptos guardaron. Una imagen que el documento declara y no se puede cargar DETIENE el PDF:
// nunca se entrega ni se publica una cotización a la que le falte en silencio. options.loadItemImage permite inyectar la carga en pruebas.
async function resolveItemImages(items, options) {
  const load = (options && options.loadItemImage) || loadImageForPdf
  const images = new Map()
  for (const it of items) {
    if (!it || !isImagePath(it.image_path) || images.has(it.image_path)) continue
    try {
      images.set(it.image_path, await load(it.image_path))
    } catch (e) {
      throw Object.assign(new Error(`No se pudo cargar la imagen del concepto «${it.name || 'sin nombre'}»; revisa tu conexión e inténtalo de nuevo`), { itemImage: true })
    }
  }
  return images
}

// Opciones de autoTable para una tabla cuyas filas pueden llevar imagen: la imagen va a la izquierda del texto, dentro de la celda del concepto. El texto conserva
// todo su contenido (se parte en el ancho restante), la imagen mantiene su proporción y la fila no se divide entre páginas. Sin imágenes no se añade nada.
function itemImageTableOptions(doc, items, images) {
  const of = (row) => { const it = items[row]; return it && isImagePath(it.image_path) ? images.get(it.image_path) : null }
  if (!items.some((_, i) => of(i))) return {}
  return {
    rowPageBreak: 'avoid',
    didParseCell: (data) => {
      if (data.section !== 'body' || data.column.index !== 0 || !of(data.row.index)) return
      data.cell.styles.cellPadding = { top: 6, right: 6, bottom: 6, left: 6 + ITEM_IMG + ITEM_IMG_GAP }
      data.cell.styles.minCellHeight = ITEM_IMG + 12
    },
    didDrawCell: (data) => {
      if (data.section !== 'body' || data.column.index !== 0) return
      const img = of(data.row.index)
      if (!img) return
      const scale = Math.min(ITEM_IMG / img.width, ITEM_IMG / img.height)
      const w = img.width * scale, h = img.height * scale
      doc.addImage(img.dataUrl, 'JPEG', data.cell.x + 6 + (ITEM_IMG - w) / 2, data.cell.y + 6 + (ITEM_IMG - h) / 2, w, h)
    },
  }
}

// Si escribir `neededHeight` más no cabe antes del margen inferior, salta de
// página y devuelve el nuevo punto de inicio; si cabe, no hace nada.
function ensureSpace(doc, y, neededHeight) {
  if (y + neededHeight > PAGE_BOTTOM) {
    doc.addPage()
    return PAGE_TOP_CONTINUATION
  }
  return y
}

// Escribe "Etiqueta: " en negritas seguido del valor en texto normal,
// en la misma línea. Devuelve la posición y siguiente.
function writeLabeledLine(doc, label, value, x, y) {
  y = ensureSpace(doc, y, 13)
  doc.setFont('helvetica', 'bold')
  doc.text(label + ': ', x, y)
  const labelWidth = doc.getTextWidth(label + ': ')
  doc.setFont('helvetica', 'normal')
  doc.text(String(value), x + labelWidth, y)
  return y + 13
}

// Igual que writeLabeledLine, pero un valor largo (p. ej. un régimen fiscal) se parte en renglones alineados bajo su valor: nada se recorta.
function writeLabeledWrapped(doc, label, value, x, y) {
  doc.setFont('helvetica', 'bold')
  const labelWidth = doc.getTextWidth(label + ': ')
  doc.setFont('helvetica', 'normal')
  const lines = doc.splitTextToSize(String(value), PAGE_RIGHT - x - labelWidth)
  y = ensureSpace(doc, y, lines.length * 13)
  doc.setFont('helvetica', 'bold'); doc.text(label + ': ', x, y)
  doc.setFont('helvetica', 'normal'); lines.forEach((line, i) => doc.text(line, x + labelWidth, y + i * 13))
  return y + lines.length * 13
}

// Texto largo: pagina línea por línea (nunca corta contenido fuera del
// margen); si un párrafo no cabe completo, continúa en la siguiente página
// sin repetir ningún encabezado.
function writeWrapped(doc, text, x, y, maxWidth) {
  doc.setFontSize(9)
  const lines = doc.splitTextToSize(text, maxWidth)
  lines.forEach((line) => {
    y = ensureSpace(doc, y, 12)
    doc.text(line, x, y)
    y += 12
  })
  return y
}

// ---------- Agrupación de conceptos (Fase 6.2) ----------
// Puramente visual: NUNCA modifica `item.item_type` ni ningún otro campo del
// item almacenado. "Adicionales" es el resultado de no reconocer el
// item_type como 'producto' ni 'servicio' — incluye legacy (sin item_type),
// manuales (item_type=null por diseño) y catálogo real con type=NULL (así
// están todos los conceptos de catálogo hoy). No es una reclasificación
// persistente ni se infiere nada por nombre/SKU/categoría/source/specs.
const ITEM_GROUPS = [
  { key: 'producto', match: (it) => it.item_type === 'producto' },
  { key: 'servicio', match: (it) => it.item_type === 'servicio' },
  { key: 'adicional', match: (it) => it.item_type !== 'producto' && it.item_type !== 'servicio' },
]

// N3-C.3: en USD el importe es el guardado (ya redondeado); en MXN se mantiene precio × cantidad, como siempre.
function lineAmountOf(it, currency) {
  return currency === 'USD' ? it.subtotal || 0 : (it.price || 0) * (it.qty || 0)
}

function specializedTableBody(items, currency, lang) {
  return items.map((it) => [
    it.name || '-',
    it.unit || '',
    String(it.qty || 0),
    formatMoneyDoc(it.price || 0, currency, lang),
    formatMoneyDoc(lineAmountOf(it, currency), currency, lang),
  ])
}

// Ensancha una columna de importes si su contenido no cabe en una línea, para que ninguna cifra se parta (p. ej. «USD 123,456.78» o «MXN 123,456.00»).
// Se aplica en inglés y en los documentos NUEVOS en español (opción fitAmounts de la publicación y del recibo congelado); la regeneración de
// documentos anteriores (recibo anterior, cotización sin publicar) conserva sus anchuras de siempre.
function widenForText(doc, fit, base, cells) {
  if (!fit) return base
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5)
  const need = Math.ceil(Math.max(...cells.map((c) => doc.getTextWidth(String(c)))) + 14)
  return Math.max(base, need)
}

// Dibuja los conceptos agrupados en Productos/Servicios/Adicionales — solo
// se imprimen los grupos que tienen al menos un concepto. Devuelve la
// posición y lista para empezar el bloque de totales (ya incluye el espacio
// después de la última tabla).
function drawGroupedItems(doc, model, y, dict, fit, images) {
  ITEM_GROUPS.forEach((group) => {
    const groupItems = model.items.filter(group.match)
    if (!groupItems.length) return
    // El título de un grupo nunca debe quedar solo al final de una página:
    // se reserva espacio para el título + al menos una fila.
    // Si la primera fila lleva imagen es más alta: el título del grupo se reserva junto con ella.
    y = ensureSpace(doc, y, images.size && isImagePath(groupItems[0].image_path) ? 40 + ITEM_IMG + 24 : 40)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(20, 20, 20)
    doc.text(dict.groups[group.key], MARGIN_X, y)
    y += 14
    const body = specializedTableBody(groupItems, model.currency, model.lang)
    const w3 = widenForText(doc, fit, 80, [dict.head_typed[3], ...body.map((r) => r[3])])
    const w4 = widenForText(doc, fit, 80, [dict.head_typed[4], ...body.map((r) => r[4])])
    autoTable(doc, {
      startY: y,
      head: [dict.head_typed],
      body,
      margin: { left: MARGIN_X, right: 48 },
      styles: { fontSize: 9.5, cellPadding: 6, textColor: [40, 45, 50] },
      headStyles: { fillColor: [18, 24, 31], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        1: { halign: 'center', cellWidth: 60 },
        2: { halign: 'center', cellWidth: 60 },
        3: { halign: 'right', cellWidth: w3 },
        4: { halign: 'right', cellWidth: w4 },
      },
      ...itemImageTableOptions(doc, groupItems, images),
    })
    y = doc.lastAutoTable.finalY + 18
  })
  return y
}

// ---------- Enlace de aceptación en línea (Fase 6.7 / bloque 6) ----------
// SOLO se dibuja cuando la publicación pasa `options.publicLink = { url, code }` (revisión nueva con su token). El enlace NUNCA forma
// parte del snapshot (no hay token en el snapshot ni en la base: solo en el PDF y en el mensaje que arma el usuario). Los PDF
// históricos no se regeneran: sin esa opción este bloque no existe y el resultado es idéntico al de antes.
// Los PDF NUEVOS ya no llevan código QR (solo el enlace clicable y la versión); los PDF ya publicados conservan el suyo y su enlace sigue funcionando.
const LINK_BLOCK_H = 96        // altura total del bloque (texto + enlace); ver drawPublicLinkBlock
const LINK_BLOCK_GAP = 16
// Alto reservado por el bloque de firma (SIG_TOP_GAP + SIG_LINE_TO_LABEL_GAP + SIG_BOTTOM_GAP): si hay enlace y firma, ambos se
// reservan JUNTOS, para que la firma nunca quede sola en una página nueva por culpa del bloque del enlace.
const SIGNATURE_BLOCK_H = 52
const LINK_TEXT_X = MARGIN_X
const LINK_TEXT_WIDTH = PAGE_RIGHT - LINK_TEXT_X

// Parte una cadena SIN espacios (el enlace) en líneas que caben en `maxWidth` con la fuente actual.
function chunkByWidth(doc, text, maxWidth) {
  const perLine = Math.max(10, Math.floor(maxWidth / doc.getTextWidth('0')))
  const lines = []
  for (let i = 0; i < text.length; i += perLine) lines.push(text.slice(i, i + perLine))
  return lines
}

// Bloque indivisible: nunca se parte entre dos páginas. Devuelve la y siguiente.
function drawPublicLinkBlock(doc, y, link, reserveBelow = 0, dict) {
  y = ensureSpace(doc, y + LINK_BLOCK_GAP, LINK_BLOCK_H + reserveBelow)
  const top = y
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(20, 20, 20)
  doc.text(dict.link_title, LINK_TEXT_X, top + 14)

  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(80, 88, 96)
  const explain = doc.splitTextToSize(dict.link_text, LINK_TEXT_WIDTH)
  let ty = top + 28
  explain.forEach((line) => { doc.text(line, LINK_TEXT_X, ty); ty += 11.5 })

  ty += 3
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(20, 20, 20)
  doc.text(dict.version + ': ' + link.code, LINK_TEXT_X, ty)
  ty += 14

  // Enlace en texto (también visible si se imprime) y clicable: una anotación sobre todo el bloque de líneas.
  doc.setFont('courier', 'normal'); doc.setFontSize(7); doc.setTextColor(20, 90, 160)
  const urlLines = chunkByWidth(doc, link.url, LINK_TEXT_WIDTH)
  const urlTop = ty - 7
  urlLines.forEach((line) => { doc.text(line, LINK_TEXT_X, ty); ty += 9 })
  doc.link(LINK_TEXT_X, urlTop, LINK_TEXT_WIDTH, urlLines.length * 9 + 1, { url: link.url })

  doc.setTextColor(20, 20, 20)
  return ty + 6
}

// Pie de página (todas las páginas): folio y versión, para identificar la hoja impresa. Solo con enlace publicado.
function drawFooters(doc, folio, code, dict) {
  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120, 128, 136)
    doc.text(dict.foot_quote(folio, code), MARGIN_X, 772)
    doc.text(dict.foot_page(i, pages), PAGE_RIGHT, 772, { align: 'right' })
  }
}

// Datos fiscales del cliente tal como se GUARDARON con el documento: [etiqueta, valor] de Razón social, RFC y Régimen fiscal.
// (El tipo de persona no se imprime en los PDF.) Un dato ausente trae valor '' y no se imprime (ni deja hueco).
function fiscalPdfFields(model, dict) {
  const c = model.client
  return { legal: [dict.legal_name, c.razon_social || ''], regimen: [dict.tax_regime, c.regimen || ''], rfc: [dict.rfc, c.rfc || ''] }
}

// Dirección de servicio: la regla de cuándo se muestra vive en pdfModel.js (showsServiceAddress); aquí solo la etiqueta.
function serviceAddressLabel(model, dict) {
  return model.quote_type === 'servicio' ? dict.service_place : dict.service_address
}

// Vencimiento: nunca la fecha actual. Fase 6.7C-1: si el modelo trae
// valid_until (PostgreSQL es la autoridad; en un PDF candidato, el valor que
// la publicación verifica contra la DB), se imprime ese valor tal cual, sin
// recalcular. Solo cuando no existe se usa el cálculo anterior
// (created_at + valid_days, en la zona horaria del navegador) — rama legacy.
// Si falta todo, no se inventa nada.
function computeVencimiento(model) {
  const en = model.lang === 'en'
  if (model.valid_until) return en ? formatYmdEn(model.valid_until) : formatValidUntilForPdf(model.valid_until)
  if (!model.created_at || !model.valid_days) return null
  const d = new Date(model.created_at)
  d.setDate(d.getDate() + Number(model.valid_days))
  return en ? formatDateEn(d) : d.toLocaleDateString('es-MX')
}

// Bloque del cliente compacto y uniforme (cotizaciones nuevas y recibos nuevos). «Cliente: nombre» en una misma línea si cabe (si no, el nombre se parte
// bajo sí mismo, alineado); después Razón social, RFC, Régimen fiscal, teléfono, correo y dirección del cliente SOLO si tienen valor: los datos cortos van
// de dos en dos y los largos ocupan el renglón completo, partidos bajo su valor para que nada se recorte. Un dato vacío no deja hueco.
// currencyLine (opcional) va a la derecha de la primera línea. Devuelve la posición siguiente.
const CLIENT_COL_GAP = 16
function drawClientBlock(doc, y, dict, name, fields, currencyLine) {
  const width = PAGE_RIGHT - MARGIN_X
  const col = (width - CLIENT_COL_GAP) / 2
  doc.setFontSize(10)
  const label = dict.customer + ': '
  doc.setFont('helvetica', 'bold'); const labelW = doc.getTextWidth(label)
  let reserved = 0
  if (currencyLine) { doc.setFontSize(9); reserved = doc.getTextWidth(currencyLine) + 12; doc.setFontSize(10) }
  doc.setFont('helvetica', 'bold')
  const nameLines = doc.splitTextToSize(String(name || '-'), width - labelW - reserved)
  nameLines.forEach((line, i) => {
    y = ensureSpace(doc, y, 13)
    doc.setFontSize(10); doc.setTextColor(20, 20, 20); doc.setFont('helvetica', 'bold')
    if (i === 0) {
      doc.text(label, MARGIN_X, y)
      if (currencyLine) { doc.setFontSize(9); doc.text(currencyLine, PAGE_RIGHT, y, { align: 'right' }); doc.setFontSize(10) }
    }
    doc.setTextColor(60, 68, 76); doc.setFont('helvetica', 'bold')
    doc.text(line, MARGIN_X + labelW, y)
    y += 13
  })
  doc.setTextColor(60, 68, 76)
  const items = fields.filter(([, value]) => value).map(([lbl, value]) => {
    const text = String(value).trim()
    doc.setFont('helvetica', 'bold'); const lw = doc.getTextWidth(lbl + ': ')
    doc.setFont('helvetica', 'normal'); const vw = doc.getTextWidth(text)
    return { label: lbl, text, lw, short: !text.includes('\n') && lw + vw <= col }
  })
  const draw = (item, x, lines, at) => {
    doc.setFont('helvetica', 'bold'); doc.text(item.label + ': ', x, at)
    doc.setFont('helvetica', 'normal'); lines.forEach((line, i) => doc.text(line, x + item.lw, at + i * 13))
  }
  // Se respeta el orden de los campos: los cortos se acomodan de dos en dos y un campo largo cierra la fila y ocupa el ancho completo.
  let pending = []
  const flush = () => {
    for (let i = 0; i < pending.length; i += 2) {
      y = ensureSpace(doc, y, 13)
      draw(pending[i], MARGIN_X, [pending[i].text], y)
      if (pending[i + 1]) draw(pending[i + 1], MARGIN_X + col + CLIENT_COL_GAP, [pending[i + 1].text], y)
      y += 13
    }
    pending = []
  }
  items.forEach((item) => {
    if (item.short) { pending.push(item); return }
    flush()
    doc.setFont('helvetica', 'normal')
    // Un correo que no cabe se parte en la «@», para no cortar el dominio a media palabra.
    const at = item.text.indexOf('@')
    const parts = at > 0 && !item.text.includes(' ') && doc.getTextWidth(item.text) > width - item.lw ? [item.text.slice(0, at), item.text.slice(at)] : [item.text]
    const lines = parts.flatMap((part) => doc.splitTextToSize(part, width - item.lw))
    y = ensureSpace(doc, y, lines.length * 13)
    draw(item, MARGIN_X, lines, y)
    y += lines.length * 13
  })
  flush()
  return y
}

// rec: fila de `quotes` (o un objeto con la misma forma antes de insertarse)
// config: fila de `app_config`
// options (opcional, Fase 6.7C-1): { logoDataUrl, strictLogo } — ver
// resolveLogoDataUrl. strictLogo (Fase 6.7C-1.1): si hay logo que dibujar y
// no se puede incrustar, buildPdfDoc LANZA en vez de seguir sin él. Solo lo
// usa la publicación de revisiones; el camino legacy conserva el
// comportamiento tolerante de siempre.
export async function buildPdfDoc(rec, config, options) {
  const model = resolveDocumentModel(rec, config)
  // Inglés con contenido capturado sin traducir: se rechaza y se nombran los campos (nada se traduce solo ni se oculta con el español).
  if (model.missing_translations.length) throw new MissingTranslationError(model.missing_translations)
  const dict = getDict(model.lang, model.dict_version)
  const fit = model.lang === 'en' || !!(options && options.fitAmounts) // ver widenForText
  const isReceipt = model.isReceipt
  // Layout especializado solo para cotizaciones (nunca recibos) con
  // quote_type conocido. Legacy (quote_type=null) y recibos conservan
  // exactamente el layout de 6.1 — sin badge, sin agrupación, sin unidad,
  // sin dirección de servicio, sin línea de vencimiento.
  const isSpecialized = !isReceipt && !!model.quote_type
  // Presentación de las cotizaciones NUEVAS (la pide la publicación). Sin esta opción, un documento anterior que se regenere sale como siempre.
  // El recibo nunca cambia.
  const compact = !isReceipt && !!(options && options.quoteLayout === 'compact')
  // Bloque del cliente uniforme: cotizaciones nuevas (compact) y recibos nuevos (con datos congelados; renderFrozenReceipt lo pide). Los documentos anteriores conservan el suyo.
  const clientCompact = compact || (isReceipt && !!(options && options.clientLayout === 'compact'))

  const doc = new jsPDF({ unit: 'pt', format: 'letter' })
  if (model.lang === 'en' && typeof doc.setLanguage === 'function') doc.setLanguage('en-US') // etiqueta de idioma del archivo; el español no la lleva (idéntico al de siempre)
  const marginX = MARGIN_X
  let y = 56
  let nameX = marginX

  // El recibo nunca lleva imágenes de conceptos.
  const itemImages = isReceipt ? new Map() : await resolveItemImages(model.items, options)
  const logoDataUrl = await resolveLogoDataUrl(model, options)
  if (logoDataUrl) {
    try {
      const imgFmt = logoDataUrl.indexOf('image/png') > -1 ? 'PNG' : 'JPEG'
      doc.addImage(logoDataUrl, imgFmt, marginX, 30, 34, 34)
      nameX = marginX + 44
    } catch (e) {
      // Camino legacy/tolerante: si el logo no se puede dibujar seguimos sin
      // él — el PDF nunca falla por esto. Modo estricto (publicación 6.7): un
      // logo declarado que no se incrusta NO se traga, porque el snapshot lo
      // referencia y el PDF publicado tiene que contenerlo de verdad.
      if (options && options.strictLogo) {
        throw new Error('No se pudo incrustar el logo en el PDF: ' + (e && e.message ? e.message : e))
      }
    }
  }

  doc.setFont('helvetica', 'bold'); doc.setFontSize(16)
  doc.text(model.company.company_name || dict.company_default, nameX, y)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90, 100, 110)
  y += 16
  const infoLine = [model.company.phone, model.company.email, model.company.address].filter(Boolean).join('  ·  ')
  doc.text(infoLine, nameX, y)

  doc.setTextColor(20, 20, 20)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13)
  const usd = model.currency === 'USD'
  const money = (v) => formatMoneyDoc(v, model.currency, model.lang)
  const baseTitle = isReceipt ? dict.title_receipt : (isSpecialized ? `${dict.title_quote} · ${dict.quote_type[model.quote_type]}` : dict.title_quote)
  const title = usd ? `${baseTitle} · USD` : baseTitle
  doc.text(title, PAGE_RIGHT, 56, { align: 'right' })
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90, 100, 110)
  doc.text((isReceipt && dict.folio_receipt ? dict.folio_receipt : dict.folio) + ': ' + model.folio, PAGE_RIGHT, 72, { align: 'right' })
  // Fase 6.7C-1.2: zona horaria explícita — el mismo created_at imprime la misma
  // fecha sin importar la zona horaria del navegador (antes dependía de ella).
  const issued = model.lang === 'en'
    ? formatDateEn(model.created_at || Date.now(), 'America/Mexico_City')
    : new Date(model.created_at || Date.now()).toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City' })
  const renewed = !isReceipt && !!model.renewal
  if (renewed) {
    // Cotización renovada (también si después se editó): solo la marca, la emisión de ESTA revisión y el vencimiento. El historial no se imprime.
    const emitted = model.lang === 'en' ? formatYmdEn(model.renewal.updated_on) : formatValidUntilForPdf(model.renewal.updated_on)
    doc.setFont('helvetica', 'bold'); doc.setTextColor(20, 20, 20)
    doc.text(dict.renewed, PAGE_RIGHT, 84, { align: 'right' })
    doc.setFont('helvetica', 'normal'); doc.setTextColor(90, 100, 110)
    doc.text(dict.issued + ': ' + emitted, PAGE_RIGHT, 96, { align: 'right' })
    doc.text(dict.valid_until + ': ' + computeVencimiento(model), PAGE_RIGHT, 108, { align: 'right' })
  } else {
    doc.text(dict.date + ': ' + issued, PAGE_RIGHT, 84, { align: 'right' })
  }
  if (isReceipt && model.related_folio) {
    doc.text(dict.receipt_quote_ref + ': ' + model.related_folio, PAGE_RIGHT, 96, { align: 'right' })
  } else if (!renewed) {
    doc.text(dict.valid_for(model.valid_days), PAGE_RIGHT, 96, { align: 'right' })
    if (isSpecialized) {
      const vencimiento = computeVencimiento(model)
      if (vencimiento) doc.text(dict.valid_until + ': ' + vencimiento, PAGE_RIGHT, 108, { align: 'right' })
    }
  }

  y = 122
  doc.setDrawColor(220, 220, 220); doc.line(marginX, y, PAGE_RIGHT, y)
  y += 20
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(20, 20, 20)
  if (!clientCompact) doc.text(dict.customer, marginX, y)
  // N3-C.3: moneda y tasa, a la derecha del renglón «Cliente» (no ocupa altura: la paginación es la misma que en MXN).
  // En inglés una cotización en pesos también lo declara (su importe lleva «MXN»); en español, sin cambios: solo la de dólares.
  // Cotizaciones nuevas: sin leyenda ni tasa en dólares (la moneda ya va en el título, en cada importe y en el total).
  const currencyLine = usd ? (compact ? null : dict.currency_usd(formatRate(model.fx_usd_mxn))) : (dict.currency_mxn ? dict.currency_mxn() : null)
  if (currencyLine && !clientCompact) {
    doc.setFontSize(9)
    doc.text(currencyLine, PAGE_RIGHT, y, { align: 'right' })
    doc.setFontSize(10)
  }
  if (!clientCompact) y += 14

  if (clientCompact) {
    const fx = fiscalPdfFields(model, dict)
    y = drawClientBlock(doc, y, dict, model.client.name, [
      fx.legal, fx.rfc,
      [dict.phone, model.client.phone],
      [dict.email, model.client.email],
      fx.regimen,
      [dict.address, model.client.address],
    ], currencyLine)
  } else {
    doc.setFontSize(10); doc.setTextColor(60, 68, 76)
    doc.setFont('helvetica', 'bold')
    doc.text(model.client.name || '-', marginX, y)
    y += 15
    // Recibos y documentos anteriores: los datos fiscales guardados (si los hay) van bajo el nombre; sin ellos no cambia nada.
    const fxl = fiscalPdfFields(model, dict)
    for (const [label, value] of [fxl.legal, fxl.regimen, fxl.rfc]) if (value) y = writeLabeledWrapped(doc, label, value, marginX, y)
    if (model.client.address) y = writeLabeledLine(doc, dict.address, model.client.address, marginX, y)
    if (model.client.phone) y = writeLabeledLine(doc, dict.phone, model.client.phone, marginX, y)
    if (model.client.email) y = writeLabeledLine(doc, dict.email, model.client.email, marginX, y)
  }

  if (!clientCompact && isSpecialized && showsServiceAddress(model)) {
    y += 6
    y = ensureSpace(doc, y, 30)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(20, 20, 20)
    doc.text(serviceAddressLabel(model, dict), marginX, y)
    y += 14
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(60, 68, 76)
    doc.text(model.service_address, marginX, y)
    y += 6
  }

  y += 8
  let ty
  if (isSpecialized) {
    ty = drawGroupedItems(doc, model, y, dict, fit, itemImages)
  } else {
    const body = model.items.map((it) => [
      it.name || '-',
      String(it.qty || 0),
      money(it.price || 0),
      money(lineAmountOf(it, model.currency)),
    ])
    const w2 = widenForText(doc, fit, 90, [dict.head_plain[2], ...body.map((r) => r[2])])
    const w3 = widenForText(doc, fit, 90, [dict.head_plain[3], ...body.map((r) => r[3])])
    autoTable(doc, {
      startY: y,
      head: [dict.head_plain],
      body,
      margin: { left: marginX, right: 48 },
      styles: { fontSize: 9.5, cellPadding: 6, textColor: [40, 45, 50] },
      headStyles: { fillColor: [18, 24, 31], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'center', cellWidth: 50 }, 2: { halign: 'right', cellWidth: w2 }, 3: { halign: 'right', cellWidth: w3 } },
      ...itemImageTableOptions(doc, model.items, itemImages),
    })
    ty = doc.lastAutoTable.finalY + 18
  }

  const totalsX = 380
  // El bloque de totales se protege como una sola unidad — nunca se parte
  // entre subtotal/descuento/IVA/total en dos páginas distintas.
  const totalsLines = 1 + (model.discount > 0 ? 1 : 0) + (model.apply_iva ? 1 : 0) + 1
  ty = ensureSpace(doc, ty, totalsLines * 15 + 14)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(60, 68, 76)
  // Importes enormes: en documentos NUEVOS (fit) la etiqueta se corre a la izquierda lo necesario para no encimarse con la cifra; sin `fit` (regeneración histórica) queda donde siempre.
  const totalsLabelX = (label, amount) => (fit ? Math.min(totalsX, PAGE_RIGHT - doc.getTextWidth(String(amount)) - doc.getTextWidth(String(label)) - 14) : totalsX)
  const totalsRow = (label, amount) => { doc.text(label, totalsLabelX(label, amount), ty); doc.text(amount, PAGE_RIGHT, ty, { align: 'right' }) }
  totalsRow(dict.subtotal, money(model.subtotal)); ty += 15
  if (model.discount > 0) { totalsRow(dict.discount, '-' + money(model.discount)); ty += 15 }
  if (model.apply_iva) { totalsRow(dict.tax(model.iva_rate), money(model.iva)); ty += 15 }
  doc.setDrawColor(220, 220, 220); doc.line(totalsX, ty, PAGE_RIGHT, ty); ty += 14
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(20, 20, 20)
  totalsRow(usd ? dict.total_usd : dict.total, money(model.total))

  // Tiempo estimado: Instalación/Servicio si existe; Venta nunca (aunque
  // exista accidentalmente un valor almacenado); legacy/recibo exactamente
  // como en 6.1 (existe y no es recibo).
  const showInstallTime = isSpecialized
    ? (model.install_time_value && (model.quote_type === 'instalacion' || model.quote_type === 'servicio'))
    : (model.install_time_value && !isReceipt)
  if (showInstallTime) {
    ty = ensureSpace(doc, ty, 35)
    ty += 22
    const unitPair = dict.install_unit[model.install_time_unit === 'dias' ? 'dias' : 'horas']
    const unitLabel = model.install_time_value == 1 ? unitPair[0] : unitPair[1]
    doc.setFontSize(10); doc.setTextColor(60, 68, 76)
    ty = writeLabeledLine(doc, dict.install_time, `${model.install_time_value} ${unitLabel}`, marginX, ty)
  }

  ty += 34
  if (model.notes) {
    ty = ensureSpace(doc, ty, 25)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(20, 20, 20)
    doc.text(dict.notes, marginX, ty); ty += 13
    doc.setFont('helvetica', 'normal'); doc.setTextColor(80, 88, 96)
    ty = writeWrapped(doc, model.notes, marginX, ty, 516) + 14
  }

  if (isReceipt) {
    // El recibo no muestra datos de pago; solo la confirmación.
    // El recibo con datos congelados no afirma pago (Donnie no registra pagos). Los anteriores conservan su texto de siempre.
    ty = ensureSpace(doc, ty, 15)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(20, 20, 20)
    // Recibo nuevo: texto neutro del diccionario (instalación, servicio o venta; sin afirmar pago). Recibo anterior en español: su texto de siempre.
    doc.text(model.lang === 'es' && !isFrozenReceipt(rec) ? dict.receipt_footer_legacy : dict.receipt_footer, marginX, ty)
  } else {
    // La cotización sí muestra cómo pagar, por si el cliente decide contratar.
    ty = ensureSpace(doc, ty, 25)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(20, 20, 20)
    doc.text(dict.payment, marginX, ty); ty += 13
    doc.setFont('helvetica', 'normal'); doc.setTextColor(80, 88, 96)
    ty = writeWrapped(doc, model.company.bank_info || '', marginX, ty, 516) + 14

    ty = ensureSpace(doc, ty, 25)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(20, 20, 20)
    doc.text(dict.terms, marginX, ty); ty += 13
    doc.setFont('helvetica', 'normal'); doc.setTextColor(80, 88, 96)
    ty = writeWrapped(doc, model.company.terms || '', marginX, ty, 516)

    // Fase 6.7 / bloque 6 — enlace de aceptación en línea (enlace clicable + versión). Solo cuando la publicación lo pide.
    if (options && options.publicLink) ty = drawPublicLinkBlock(doc, ty, options.publicLink, isSpecialized && !compact ? SIGNATURE_BLOCK_H : 0, dict)

    // Fase 6.2.1 — espacio físico de aceptación. Solo representación visual:
    // no se guarda firma, nombre, fecha ni estado de aceptación en ningún
    // lado. Exclusivo de cotizaciones especializadas (legacy y recibos no
    // se tocan) — va al final, después de Términos, porque representa la
    // aceptación del documento completo.
    // Las cotizaciones nuevas ya no llevan este espacio: la aceptación se hace en la página pública.
    if (isSpecialized && !compact) {
      const SIG_LINE_WIDTH = 220
      const SIG_TOP_GAP = 28
      const SIG_LINE_TO_LABEL_GAP = 14
      const SIG_BOTTOM_GAP = 10
      // Bloque indivisible: separación superior + línea + texto + separación
      // inferior se protegen juntos, nunca en dos páginas distintas.
      ty = ensureSpace(doc, ty, SIG_TOP_GAP + SIG_LINE_TO_LABEL_GAP + SIG_BOTTOM_GAP)
      ty += SIG_TOP_GAP
      doc.setDrawColor(120, 120, 120)
      doc.line(marginX, ty, marginX + SIG_LINE_WIDTH, ty)
      ty += SIG_LINE_TO_LABEL_GAP
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(80, 88, 96)
      doc.text(dict.signature, marginX + SIG_LINE_WIDTH / 2, ty, { align: 'center' })
    }
  }

  if (!isReceipt && options && options.publicLink) drawFooters(doc, model.folio, options.publicLink.code, dict)

  return doc
}

// Fase 6.5 — "moderna" se define por la presencia real del snapshot de
// empresa (igual que pdfModel.js: rec.company_snapshot), nunca únicamente
// por `contracted` — así una cotización legacy contratada nunca queda
// atrapada por las reglas estrictas pensadas para el modelo moderno.
function isModernQuote(rec) {
  return !!rec.company_snapshot
}

// Recibo con datos congelados: se dibuja SOLO con su fila y el logo recibido — nunca Ajustes ni una dirección viva.
export async function renderFrozenReceipt(row, logoDataUrl) {
  if (logoDataUrl) {
    try {
      assertLogoEmbeddable(logoDataUrl)
    } catch {
      // El archivo fijado no se puede dibujar: lib/receiptPdf.js lo distingue de un fallo pasajero.
      throw Object.assign(new Error('el logo no se puede incrustar'), { logoUnreadable: true })
    }
  }
  const doc = await buildPdfDoc(row, {}, { logoDataUrl, strictLogo: true, fitAmounts: true, clientLayout: 'compact' })
  return doc.output('blob')
}

// Decide de dónde debe salir el PDF que se le entrega al usuario al
// descargar un registro YA GUARDADO (Historial, ficha de cliente — nunca se
// usa en el guardado mismo, que ya tiene su propio Blob recién generado).
// Solo lectura, salvo la PRIMERA descarga de un recibo con datos congelados,
// que guarda y confirma su PDF (lib/receiptPdf.js).
//
// Reglas (Fase 6.5, aprobadas):
// - Recibo con datos congelados: su PDF confirmado; si aún no existe, se
//   genera, se guarda y se confirma antes de entregarlo.
// - Recibo anterior: siempre regenera, como siempre.
// - Cotización moderna Y contratada ("frozen"): su PDF persistido es la
//   única fuente de verdad aceptable. Si no hay pdf_storage_path, o la
//   descarga falla, es una INCONSISTENCIA real (no se trata como legacy) y
//   se reporta como error — jamás se regenera silenciosamente, para no
//   inventar una fidelidad histórica que no existe.
// - Cualquier otro caso (precontrato moderno, legacy con o sin contratar):
//   si hay path y la descarga funciona, se usa; si no, se regenera con
//   buildPdfDoc — comportamiento tolerante, igual que siempre.
// N3-K1: un documento sin copia propia de la empresa se arma con los Ajustes vigentes. Si no hay nombre de empresa (p. ej. tras reiniciar la
// sección), no se genera: saldría sin datos, cambiando un documento que ya se había entregado.
const missingCompany = (rec, config) => !rec.company_snapshot && !String(config?.company_name || '').trim()
const MISSING_COMPANY = 'Este documento antiguo no guardó una copia de los datos de tu empresa y en Ajustes falta el nombre. Completa Ajustes → Empresa y vuelve a descargarlo.'

export async function resolveQuoteDownload(rec, config) {
  const filename = quotePdfFilename(rec)
  if (rec.status === 'recibo') {
    if (isFrozenReceipt(rec)) return resolveReceiptPdf(rec, { render: renderFrozenReceipt })
    if (missingCompany(rec, config)) return { ok: false, message: MISSING_COMPANY }
    const doc = await buildPdfDoc(rec, config)
    return { ok: true, blob: doc.output('blob'), filename }
  }

  const frozenModern = isModernQuote(rec) && rec.contracted === true

  if (rec.pdf_storage_path) {
    const blob = await downloadPersistedPdf(rec.pdf_storage_path)
    if (blob) return { ok: true, blob, filename }
    if (frozenModern) {
      return {
        ok: false,
        message: 'No fue posible recuperar el PDF original de esta cotización contratada. No se generará una copia nueva para no reemplazar el archivo histórico.',
      }
    }
    // Una revisión publicada solo se entrega como su archivo exacto: nunca se arma una copia distinta a partir de la fila.
    if (rec.content_revision) {
      return { ok: false, message: 'No se pudo descargar el PDF de la versión vigente. No se generó una copia distinta; revisa tu conexión e inténtalo de nuevo.' }
    }
  } else if (frozenModern) {
    return { ok: false, message: 'Esta cotización contratada no tiene disponible su PDF histórico.' }
  }

  if (missingCompany(rec, config)) return { ok: false, message: MISSING_COMPANY }

  let doc
  try {
    doc = await buildPdfDoc(rec, config)
  } catch (e) {
    if (e && e.itemImage) return { ok: false, message: e.message + '. No se descargó nada.' }
    throw e
  }
  return { ok: true, blob: doc.output('blob'), filename }
}

// Fase 6.5 — genera el PDF final de una cotización MODERNA y lo sube
// (upsert) a su ruta canónica, para usarse como paso obligatorio ANTES de
// contratar (nunca best-effort en ese momento — ver app/historial/page.js).
// No escribe `pdf_storage_path` en la DB: eso lo hace el llamador, como
// parte del mismo UPDATE que congela la cotización. Reutilizable tal cual
// para un futuro flujo de aceptación digital (Fase 6.5, punto 17).
export async function ensureQuotePdfPersisted(rec, config) {
  let doc
  try {
    doc = await buildPdfDoc(rec, config)
  } catch (e) {
    return { ok: false }
  }
  const blob = doc.output('blob')
  const path = getQuotePdfPath(rec.id)
  const up = await uploadQuotePdf(path, blob)
  if (!up.ok) return { ok: false }
  return { ok: true, path }
}
