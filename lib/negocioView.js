// lib/negocioView.js — N4 (ronda Donnie): cálculos de «Mi negocio». Módulo PURO: sin React, sin red.
//
// Criterios (qué entra en cada indicador):
//  · Solo se cuentan filas de `quotes` con status='cotizacion'. Un recibo NUNCA es una cotización nueva: solo aporta la fecha de aceptación.
//  · «Cotizado» usa la fecha de creación de la cotización. «Aceptado en el periodo» usa la fecha del recibo asociado.
//  · La tasa compara las cotizaciones creadas en el periodo con las de ESE MISMO grupo que fueron aceptadas (aunque después se cancelaran).
//  · Servicios realizados: el periodo corresponde a la fecha PROGRAMADA (no se guarda cuándo se marcó como realizado).
//  · Sin fecha confiable → el registro queda fuera de ese cálculo y se informa cuántos son.
//  · MXN y USD nunca se suman. Los importes son el total con IVA de cada cotización.
//  · Días y meses en la zona del negocio (America/Mexico_City). Las eliminadas no llegan: la base no las entrega.
import { stateOf } from './historialView'
import { isExpiredOffer, todayMX } from './quoteValidity'
import { mexicoCityDate } from './quoteRevision'
import { daysOf } from './agendaView'

export const PERIOD_OPTIONS = [['este_mes', 'Este mes'], ['mes_anterior', 'Mes anterior'], ['ultimos_3', 'Últimos 3 meses'], ['este_anio', 'Este año'], ['personalizado', 'Personalizado']]
export const CURRENCY_OPTIONS = [['MXN', 'Pesos (MXN)'], ['USD', 'Dólares (USD)']]
export const TYPE_OPTIONS = [['todos', 'Todos los tipos'], ['instalacion', 'Instalación'], ['servicio', 'Servicios'], ['venta', 'Venta de productos'], ['sin_tipo', 'Sin tipo']]
export const TYPE_NAME = Object.fromEntries(TYPE_OPTIONS.slice(1))
const QUOTE_TYPES = ['instalacion', 'servicio', 'venta']
const EXPIRING_DAYS = 7
export const TREND_MONTHS = 6

export const DETAIL_KEYS = [
  'cotizado', 'aceptado', 'tasa', 'dias', 'canceladas', 'realizados',
  'por_cerrar', 'vencen', 'vencidas', 'por_agendar', 'agendados', 'confirmados', 'sin_cerrar',
  'sin_recibo', 'sin_fecha_cancelacion', 'sin_fecha_programada', 'sin_vigencia',
]

const YMD = /^\d{4}-\d{2}-\d{2}$/
const YM = /^\d{4}-\d{2}$/
const isDay = (s) => typeof s === 'string' && YMD.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
const pick = (value, options, fallback) => (options.some(([v]) => v === value) ? value : fallback)

// ---------- Filtros en la dirección (así se conservan al volver) ----------
export function filtersFrom(params) {
  const get = (k) => (params && params.get(k)) || ''
  const periodo = pick(get('periodo'), PERIOD_OPTIONS, 'este_mes')
  const detalle = DETAIL_KEYS.includes(get('detalle')) ? get('detalle') : ''
  const custom = periodo === 'personalizado'
  return {
    periodo,
    moneda: pick(get('moneda'), CURRENCY_OPTIONS, 'MXN'),
    tipo: pick(get('tipo'), TYPE_OPTIONS, 'todos'),
    desde: custom && isDay(get('desde')) ? get('desde') : '',
    hasta: custom && isDay(get('hasta')) ? get('hasta') : '',
    detalle,
    mes: detalle && YM.test(get('mes')) ? get('mes') : '',
  }
}
export function queryOf(f) {
  const p = new URLSearchParams()
  if (f.periodo !== 'este_mes') p.set('periodo', f.periodo)
  if (f.moneda !== 'MXN') p.set('moneda', f.moneda)
  if (f.tipo !== 'todos') p.set('tipo', f.tipo)
  if (f.periodo === 'personalizado') { if (f.desde) p.set('desde', f.desde); if (f.hasta) p.set('hasta', f.hasta) }
  if (f.detalle) { p.set('detalle', f.detalle); if (f.mes) p.set('mes', f.mes) }
  const q = p.toString()
  return q ? `?${q}` : ''
}

// ---------- Fechas ----------
const parts = (ymd) => ymd.split('-').map(Number)
const toYmd = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)
const monthStart = (ymd, shift = 0) => { const [y, m] = parts(ymd); return toYmd(y, m + shift, 1) }
const monthEnd = (ymd) => { const [y, m] = parts(ymd); return toYmd(y, m + 1, 0) }
// Mismo día del mes, `shift` meses atrás, sin pasarse del último día de ese mes.
const sameDay = (ymd, shift) => { const [, , d] = parts(ymd); const first = monthStart(ymd, shift); const [y, m] = parts(first); return toYmd(y, m, Math.min(d, parts(monthEnd(first))[2])) }
const addDays = (ymd, n) => { const [y, m, d] = parts(ymd); return toYmd(y, m, d + n) }
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
const SHORT = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const dayLabel = (ymd) => (ymd ? SHORT.format(new Date(`${ymd}T00:00:00Z`)) : '')
const MONTH_SHORT = new Intl.DateTimeFormat('es-MX', { month: 'short', timeZone: 'UTC' })
const MONTH_LONG = new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' })
export const monthLabel = (ym) => MONTH_LONG.format(new Date(`${ym}-01T00:00:00Z`))
const rangeLabel = (from, to) => (from === to ? dayLabel(from) : `${dayLabel(from)} – ${dayLabel(to)}`)

// → { ok, from, to, label, prev: { from, to, label } } | { ok: false, message }
export function periodRange(f, today) {
  let from, to, pFrom, pTo
  if (f.periodo === 'mes_anterior') {
    from = monthStart(today, -1); to = monthEnd(from); pFrom = monthStart(today, -2); pTo = monthEnd(pFrom)
  } else if (f.periodo === 'ultimos_3') {
    from = monthStart(today, -2); to = today; pFrom = monthStart(today, -5); pTo = sameDay(today, -3)
  } else if (f.periodo === 'este_anio') {
    const [y] = parts(today); from = toYmd(y, 1, 1); to = today; pFrom = toYmd(y - 1, 1, 1); pTo = sameDay(today, -12)
  } else if (f.periodo === 'personalizado') {
    if (!f.desde || !f.hasta) return { ok: false, message: 'Elige las dos fechas del periodo.' }
    if (f.desde > f.hasta) return { ok: false, message: 'La fecha inicial es posterior a la final.' }
    from = f.desde; to = f.hasta; pTo = addDays(from, -1); pFrom = addDays(pTo, -daysBetween(from, to))
  } else {
    from = monthStart(today); to = today; pFrom = monthStart(today, -1); pTo = sameDay(today, -1)
  }
  return { ok: true, from, to, label: rangeLabel(from, to), prev: { from: pFrom, to: pTo, label: rangeLabel(pFrom, pTo) } }
}

// ---------- Registros ----------
const dayOf = (instant) => (instant ? mexicoCityDate(instant) || '' : '')
const cents = (n) => { const v = Math.round(Number(n) * 100); return Number.isFinite(v) ? v : 0 }
export const sumCents = (list) => list.reduce((acc, r) => acc + r.cents, 0)

// Filas de la base → cotizaciones (con su fecha de aceptación tomada del recibo) y servicios (con los datos de su cotización).
export function buildRecords(data, now = Date.now()) {
  const receipts = new Map()
  for (const r of data.quotes) if (r.status === 'recibo' && r.related_folio && !receipts.has(r.related_folio)) receipts.set(r.related_folio, r)
  const quotes = []
  const byId = new Map()
  const folios = new Set()
  for (const row of data.quotes) {
    if (row.status !== 'cotizacion') continue
    const receipt = receipts.get(row.folio)
    const rec = {
      id: row.id, folio: row.folio, client: row.client_name || '', row,
      type: QUOTE_TYPES.includes(row.quote_type) ? row.quote_type : 'sin_tipo',
      currency: row.currency === 'USD' ? 'USD' : 'MXN',
      cents: cents(row.total),
      state: stateOf(row),
      expired: isExpiredOffer(row, now),
      createdDay: dayOf(row.created_at),
      acceptedDay: receipt ? dayOf(receipt.created_at) : '',
      cancelledDay: dayOf(row.cancelled_at),
      validUntil: isDay(row.valid_until) ? row.valid_until : '',
      receiptFolio: receipt ? receipt.folio : '',
    }
    quotes.push(rec); byId.set(rec.id, rec); folios.add(rec.folio)
  }
  const orphanReceipts = data.quotes.filter((r) => r.status === 'recibo' && !folios.has(r.related_folio)).length
  const services = data.services.map((s) => {
    const q = byId.get(s.quote_id)
    const days = s.start_at ? daysOf(s.start_at, s.duration_minutes) : []
    return {
      id: s.id, status: s.status, serviceType: s.service_type || 'Servicio', quoteId: s.quote_id,
      folio: q ? q.folio : '', client: q ? q.client : '', type: q ? q.type : 'sin_tipo',
      startAt: s.start_at || '', durationMinutes: s.duration_minutes,
      startDay: days[0] || '', lastDay: days.length ? days[days.length - 1] : '',
    }
  })
  return { quotes, services, orphanReceipts }
}

const inRange = (day, r) => !!day && day >= r.from && day <= r.to
const median = (values) => {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}
const newestFirst = (field) => (a, b) => (b[field] || '').localeCompare(a[field] || '') || a.folio.localeCompare(b.folio)
const oldestFirst = (field) => (a, b) => (a[field] || '9999').localeCompare(b[field] || '9999') || a.folio.localeCompare(b.folio)

// Todo lo que pinta la pantalla. Cada indicador trae SUS registros: la cifra y el detalle no pueden diferir.
export function buildModel(records, filters, now = Date.now()) {
  const today = todayMX(now)
  const byType = (r) => filters.tipo === 'todos' || r.type === filters.tipo
  const typed = records.quotes.filter(byType)
  const quotes = typed.filter((q) => q.currency === filters.moneda)
  const services = records.services.filter(byType)
  const range = periodRange(filters, today)

  const open = quotes.filter((q) => q.state === 'cotizacion' && !q.expired)
  const soon = addDays(today, EXPIRING_DAYS)
  const active = services.filter((s) => s.status === 'agendado' || s.status === 'confirmado')
  const srv = (status) => services.filter((s) => s.status === status).sort(oldestFirst('startDay'))
  const current = {
    por_cerrar: [...open].sort(newestFirst('createdDay')),
    vencen: open.filter((q) => q.validUntil && q.validUntil <= soon).sort(oldestFirst('validUntil')),
    vencidas: quotes.filter((q) => q.state === 'cotizacion' && q.expired).sort(newestFirst('validUntil')),
    sin_vigencia: open.filter((q) => !q.validUntil),
    por_agendar: srv('pendiente_agendar'),
    agendados: srv('agendado'),
    confirmados: srv('confirmado'),
    sin_cerrar: active.filter((s) => s.lastDay && s.lastDay < today).sort(oldestFirst('startDay')),
  }
  // Sin fecha: no se pueden asignar a ningún periodo, así que se informan todos (con los filtros de tipo y moneda).
  const excluded = {
    sin_recibo: quotes.filter((q) => q.state === 'contratado' && !q.acceptedDay),
    sin_fecha_cancelacion: quotes.filter((q) => q.state === 'cancelado' && !q.cancelledDay),
    sin_fecha_programada: services.filter((s) => s.status === 'realizado' && !s.startDay),
  }

  const inPeriod = (r) => {
    const created = quotes.filter((q) => inRange(q.createdDay, r))
    const accepted = quotes.filter((q) => q.state === 'contratado' && inRange(q.acceptedDay, r))
    return { created, accepted }
  }
  let period = null
  let previous = null
  if (range.ok) {
    const { created, accepted } = inPeriod(range)
    const won = created.filter((q) => q.state === 'contratado' || q.state === 'cancelado')
    const dated = won.filter((q) => q.acceptedDay)
    const days = dated.map((q) => Math.max(0, daysBetween(q.createdDay, q.acceptedDay)))
    period = {
      cotizado: created.sort(newestFirst('createdDay')),
      aceptado: accepted.sort(newestFirst('acceptedDay')),
      tasa: won.sort(newestFirst('createdDay')),
      dias: dated,
      canceladas: quotes.filter((q) => q.state === 'cancelado' && inRange(q.cancelledDay, range)).sort(newestFirst('cancelledDay')),
      realizados: services.filter((s) => s.status === 'realizado' && inRange(s.startDay, range)).sort(newestFirst('startDay')),
      rate: created.length ? Math.round((won.length * 100) / created.length) : null,
      cancelledAfter: won.filter((q) => q.state === 'cancelado').length,
      medianDays: median(days),
      daysWithoutDate: won.length - dated.length,
      otherCurrency: typed.filter((q) => q.currency !== filters.moneda && inRange(q.createdDay, range)).length,
      byType: TYPE_OPTIONS.slice(1).map(([value, label]) => {
        const c = created.filter((q) => q.type === value)
        const a = accepted.filter((q) => q.type === value)
        return { value, label, cotizado: { n: c.length, cents: sumCents(c) }, aceptado: { n: a.length, cents: sumCents(a) } }
      }).filter((t) => t.cotizado.n || t.aceptado.n),
    }
    const before = inPeriod(range.prev)
    previous = { cotizado: before.created.length, aceptado: before.accepted.length }
  }

  const trend = Array.from({ length: TREND_MONTHS }, (_, i) => {
    const from = monthStart(today, i - (TREND_MONTHS - 1))
    const { created, accepted } = inPeriod({ from, to: monthEnd(from) })
    return {
      ym: from.slice(0, 7), label: MONTH_SHORT.format(new Date(`${from}T00:00:00Z`)).replace('.', ''),
      cotizado: { n: created.length, cents: sumCents(created) }, aceptado: { n: accepted.length, cents: sumCents(accepted) },
    }
  })

  return {
    today, range, period, previous, current, excluded, trend,
    hasUsd: records.quotes.some((q) => q.currency === 'USD'),
    hasUntyped: records.quotes.some((q) => q.type === 'sin_tipo'),
    orphanReceipts: records.orphanReceipts,
    isEmpty: records.quotes.length === 0 && records.services.length === 0,
    periodIsEmpty: !!period && !period.cotizado.length && !period.aceptado.length && !period.canceladas.length && !period.realizados.length,
  }
}

// Porcentajes enteros que suman 100 (restos mayores), para la leyenda de «Por tipo». Todo en cero → todo 0.
export function shares(values) {
  const total = values.reduce((a, b) => a + b, 0)
  if (!total) return values.map(() => 0)
  const exact = values.map((v) => (v * 100) / total)
  const out = exact.map(Math.floor)
  const left = 100 - out.reduce((a, b) => a + b, 0)
  exact.map((e, i) => [e - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, left).forEach(([, i]) => { out[i] += 1 })
  return out
}
// Junto a una parte diminuta no se escribe «100 %».
export const shareLabel = (pct, cents, total) => (cents > 0 && pct === 0 ? '<1 %' : pct === 100 && cents < total ? '>99 %' : `${pct} %`)

// ---------- Detalle de un indicador ----------
const money = (list) => sumCents(list)
const DETAIL = {
  cotizado: { title: 'Cotizado', scope: 'period', date: 'createdDay', dateLabel: 'Creada', explain: 'Cotizaciones creadas en el periodo, en cualquier estado. Los recibos no se cuentan.' },
  aceptado: { title: 'Aceptado en el periodo', scope: 'period', date: 'acceptedDay', dateLabel: 'Aceptada', explain: 'Cotizaciones aceptadas cuyo recibo tiene fecha en el periodo, aunque se hayan creado antes. No incluye contrataciones canceladas. No es dinero cobrado.' },
  tasa: { title: 'Aceptadas del grupo creado en el periodo', scope: 'period', date: 'createdDay', dateLabel: 'Creada', explain: 'De las cotizaciones creadas en el periodo, las que fueron aceptadas (incluye las canceladas después).' },
  dias: { title: 'Días hasta aceptar', scope: 'period', date: 'acceptedDay', dateLabel: 'Aceptada', explain: 'Cotizaciones creadas en el periodo que fueron aceptadas y tienen recibo: días entre la creación y el recibo.' },
  canceladas: { title: 'Contrataciones canceladas', scope: 'period', date: 'cancelledDay', dateLabel: 'Cancelada', explain: 'Contrataciones canceladas en el periodo (por fecha de cancelación). Antes habían sido aceptadas.' },
  realizados: { title: 'Servicios realizados', scope: 'period', kind: 'service', explain: 'Servicios marcados como realizados. El periodo corresponde a su fecha programada, no a cuándo se marcaron.' },
  por_cerrar: { title: 'Por cerrar', scope: 'current', date: 'createdDay', dateLabel: 'Creada', explain: 'Cotizaciones abiertas y vigentes hoy.' },
  vencen: { title: 'Vencen en 7 días', scope: 'current', date: 'validUntil', dateLabel: 'Vence', explain: 'Cotizaciones abiertas cuya vigencia termina entre hoy y dentro de 7 días.' },
  vencidas: { title: 'Vencidas', scope: 'current', date: 'validUntil', dateLabel: 'Venció', explain: 'Cotizaciones sin aceptar cuya vigencia ya terminó.' },
  por_agendar: { title: 'Servicios por agendar', scope: 'current', kind: 'service', explain: 'Servicios que todavía no tienen fecha.' },
  agendados: { title: 'Servicios agendados', scope: 'current', kind: 'service', explain: 'Servicios con estado «Agendado».' },
  confirmados: { title: 'Servicios confirmados', scope: 'current', kind: 'service', explain: 'Servicios con estado «Confirmado».' },
  sin_cerrar: { title: 'Fecha pasada sin cerrar', scope: 'current', kind: 'service', explain: 'Agendados o confirmados cuya fecha ya pasó. Falta actualizar su estado; no significa que no se hicieran.' },
  sin_recibo: { title: 'Aceptadas sin recibo', scope: 'excluded', date: 'createdDay', dateLabel: 'Creada', explain: 'Están aceptadas pero no tienen recibo: sin fecha confiable, quedan fuera de «Aceptado en el periodo».' },
  sin_fecha_cancelacion: { title: 'Canceladas sin fecha de cancelación', scope: 'excluded', date: 'createdDay', dateLabel: 'Creada', explain: 'Sin fecha de cancelación: quedan fuera de «Canceladas».' },
  sin_fecha_programada: { title: 'Realizados sin fecha programada', scope: 'excluded', kind: 'service', explain: 'Sin fecha programada: quedan fuera de «Servicios realizados».' },
  sin_vigencia: { title: 'Abiertas sin fecha de vigencia', scope: 'current', date: 'createdDay', dateLabel: 'Creada', explain: 'Se cuentan como abiertas, pero no aparecen en los vencimientos.' },
}

// → { key, title, explain, kind, scope, dateLabel, date, records, cents, rangeLabel } | null. `mes` (YYYY-MM) sustituye al periodo (barras de la tendencia).
export function detailOf(model, filters) {
  const def = DETAIL[filters.detalle]
  if (!def) return null
  const key = filters.detalle
  let records
  let label = ''
  if (def.scope === 'current') records = model.current[key]
  else if (def.scope === 'excluded') records = model.excluded[key]
  else if (filters.mes && model.month) { records = model.month[key] || []; label = monthLabel(filters.mes) }
  else { records = model.period ? model.period[key] : []; label = model.range.ok ? model.range.label : '' }
  return { key, ...def, kind: def.kind || 'quote', records, cents: def.kind === 'service' ? 0 : money(records), rangeLabel: label }
}

// Modelo + detalle de un mes de la tendencia (mismos criterios que el periodo).
export function modelFor(records, filters, now = Date.now()) {
  const model = buildModel(records, filters, now)
  if (filters.mes && (filters.detalle === 'cotizado' || filters.detalle === 'aceptado')) {
    const from = `${filters.mes}-01`
    if (isDay(from)) model.month = buildModel(records, { ...filters, periodo: 'personalizado', desde: from, hasta: monthEnd(from) }, now).period
  }
  return model
}
