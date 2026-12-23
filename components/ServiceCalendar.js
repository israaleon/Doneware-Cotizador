// components/ServiceCalendar.js — N3-J: «Vista calendario» mensual de la Agenda de servicios. Usa los mismos datos y filtros que la lista (no consulta nada
// ni toca Google Calendar). Cada servicio se abre con el mismo flujo que en la lista (onOpen). Los que no tienen fecha se alcanzan desde «Sin fecha · N».
// En pantallas chicas cada día con servicios es un botón que abre la lista del día; en las demás, lo que no cabe en la celda se abre con «+N más».
'use client'
import { useState, useSyncExternalStore } from 'react'
import { SERVICE_STATUS_LABEL as STATUS_LABEL, SERVICE_STATUS_BADGE as STATUS_BADGE } from '@/lib/serviceStatus'
import { isQuoteCancelled } from '@/lib/serviceGuard'
import { syncViewOf } from '@/lib/serviceSyncView'
import { timeLabel, dayKey } from '@/lib/agendaView'
import { monthCells, servicesByDay, shiftMonth } from '@/lib/calendarGrid'
import DonnieIcon from '@/components/DonnieIcon'
import DonnieModal from '@/components/DonnieModal'

const WEEKDAYS = [['Dom', 'domingo'], ['Lun', 'lunes'], ['Mar', 'martes'], ['Mié', 'miércoles'], ['Jue', 'jueves'], ['Vie', 'viernes'], ['Sáb', 'sábado']]
const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t)
const utcNoon = (key) => { const [y, m, d = 1] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d, 12)) }
const monthTitle = (month) => cap(new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utcNoon(month)))
const dayTitle = (key) => cap(new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utcNoon(key)))
const plural = (n) => (n === 1 ? '1 servicio' : `${n} servicios`)

// Tamaño de la celda según el ancho: 'compact' (teléfono), 'mid' (tableta / ventana angosta) o 'wide'.
const sizeNow = () => (window.matchMedia('(max-width: 599.98px)').matches ? 'compact' : window.matchMedia('(max-width: 1099.98px)').matches ? 'mid' : 'wide')
function watchSize(cb) {
  const queries = ['(max-width: 599.98px)', '(max-width: 1099.98px)'].map((q) => window.matchMedia(q))
  queries.forEach((q) => q.addEventListener('change', cb))
  return () => queries.forEach((q) => q.removeEventListener('change', cb))
}
const MAX_PER_CELL = { compact: 2, mid: 2, wide: 3 }

// Color con los mismos tonos que Donnie usa en la lista; una contratación cancelada se ve neutra.
const toneOf = (s) => (isQuoteCancelled(s.quotes) ? 'neutral' : STATUS_BADGE[s.status] || 'neutral')
const statusOf = (s) => (isQuoteCancelled(s.quotes) ? 'Contratación cancelada' : STATUS_LABEL[s.status] || 'Estado no reconocido')
const needsReview = (s) => syncViewOf(s).attention && !isQuoteCancelled(s.quotes)
const nameOf = (s) => s.quotes?.client_name || 'Cliente'
const describe = (s) => [s.start_at ? timeLabel(s.start_at) : 'Sin fecha', nameOf(s), s.service_type || 'Servicio', statusOf(s), needsReview(s) ? 'Calendar por revisar' : ''].filter(Boolean).join(', ')

function EventChip({ s, onOpen }) {
  return (
    <button type="button" className={`dn-cal-ev dn-t-${toneOf(s)}`} data-testid="cal-ev" data-id={s.id} data-status={s.status} title={describe(s)} aria-label={`Abrir servicio: ${describe(s)}`} onClick={() => onOpen(`/servicios/${s.id}`)}>
      <b>{timeLabel(s.start_at)}{needsReview(s) ? <i className="dn-cal-warn" aria-hidden="true">!</i> : null}</b>
      <span>{nameOf(s)}</span>
    </button>
  )
}

function DayList({ items, onOpen }) {
  return (
    <ul className="dn-cal-list">
      {items.map((s) => {
        const sync = syncViewOf(s)
        return (
          <li key={s.id}>
            <button type="button" className="dn-cal-item" data-testid="cal-list-item" data-id={s.id} onClick={() => onOpen(`/servicios/${s.id}`)}>
              <span className="dn-cal-item-time">{s.start_at ? timeLabel(s.start_at) : '—'}</span>
              <span className="dn-cal-item-main">
                <b>{nameOf(s)}</b>
                <small>{s.service_type || 'Servicio'} · Cotización {s.quotes?.folio}</small>
                <span className="dn-cal-item-chips">
                  <span className={`dn-h-chip dn-t-${toneOf(s)}`}>{statusOf(s)}</span>
                  {sync.label ? <span className={`dn-h-chip dn-t-${sync.tone}`}>Calendar: {sync.label}</span> : null}
                </span>
              </span>
              <DonnieIcon name="right" />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export default function ServiceCalendar({ services, undated, now, month, onMonth, onOpen }) {
  const size = useSyncExternalStore(watchSize, sizeNow, () => 'wide')
  const [open, setOpen] = useState(null) // 'AAAA-MM-DD' | 'sin-fecha' | null
  const today = dayKey(now)
  const byDay = servicesByDay(services)
  const cells = monthCells(month)
  const inMonth = cells.reduce((n, c) => n + (c.inMonth ? (byDay.get(c.key)?.length || 0) : 0), 0)
  const max = MAX_PER_CELL[size]
  const compact = size === 'compact'

  const openItems = open === 'sin-fecha' ? undated : open ? byDay.get(open) || [] : []
  const go = (path) => { setOpen(null); onOpen(path) }

  return (
    <section className="dn-cal" data-testid="svc-calendar" aria-label="Calendario de servicios">
      <div className="dn-cal-head">
        <div className="dn-cal-nav">
          <button type="button" className="dn-cal-arrow" aria-label="Mes anterior" data-testid="cal-prev" onClick={() => onMonth(shiftMonth(month, -1))}><DonnieIcon name="left" /></button>
          <h2 aria-live="polite" data-testid="cal-title" data-month={month}>{monthTitle(month)}</h2>
          <button type="button" className="dn-cal-arrow" aria-label="Mes siguiente" data-testid="cal-next" onClick={() => onMonth(shiftMonth(month, 1))}><DonnieIcon name="right" /></button>
          <button type="button" className="dn-h-btn dn-h-sm" data-testid="cal-today" onClick={() => onMonth(today.slice(0, 7))}>Hoy</button>
        </div>
        <button type="button" className="dn-h-btn dn-h-sm dn-cal-undated" data-testid="cal-undated" disabled={!undated.length} onClick={() => setOpen('sin-fecha')}>
          Sin fecha <span className="dn-h-n">{undated.length}</span>
        </button>
      </div>

      {!inMonth && <p className="dn-cal-empty" role="status" data-testid="cal-empty">No hay servicios en este mes con los filtros actuales.</p>}

      <div className="dn-cal-grid">
        {WEEKDAYS.map(([short, long]) => <div key={short} className="dn-cal-wd" title={long} aria-hidden="true">{compact ? short.charAt(0) : short}</div>)}
        {cells.map((c) => {
          if (!c.inMonth) return <div key={c.key} className="dn-cal-cell" data-out="1" aria-hidden="true"><span className="dn-cal-num">{c.day}</span></div>
          const items = byDay.get(c.key) || []
          const label = `${dayTitle(c.key)}: ${items.length ? plural(items.length) : 'sin servicios'}`
          const props = { className: 'dn-cal-cell', 'data-day': c.key, 'data-today': c.key === today ? '1' : undefined, 'data-count': items.length }
          if (compact) {
            if (!items.length) return <div key={c.key} {...props} role="group" aria-label={label}><span className="dn-cal-num">{c.day}</span></div>
            return (
              <button key={c.key} type="button" {...props} aria-label={`${label}. Ver la lista del día`} onClick={() => setOpen(c.key)}>
                <span className="dn-cal-num">{c.day}</span>
                {items.slice(0, max).map((s) => <span key={s.id} className={`dn-cal-dot dn-t-${toneOf(s)}`} data-attn={needsReview(s) ? '1' : undefined}>{timeLabel(s.start_at)}</span>)}
                {items.length > max ? <span className="dn-cal-plus">+{items.length - max}</span> : null}
              </button>
            )
          }
          return (
            <div key={c.key} {...props} role="group" aria-label={label}>
              {items.length
                ? <button type="button" className="dn-cal-num dn-cal-daybtn" aria-label={`Ver la lista de ${dayTitle(c.key)}`} onClick={() => setOpen(c.key)}>{c.day}</button>
                : <span className="dn-cal-num">{c.day}</span>}
              {items.slice(0, max).map((s) => <EventChip key={s.id} s={s} onOpen={onOpen} />)}
              {items.length > max ? <button type="button" className="dn-cal-more" data-testid="cal-more" onClick={() => setOpen(c.key)}>+{items.length - max} más</button> : null}
            </div>
          )
        })}
      </div>

      <div className="dn-cal-legend" aria-label="Colores">
        <span><i className="dn-t-cot" />Pendiente de agendar</span>
        <span><i className="dn-t-rec" />Agendado, confirmado o realizado</span>
        <span><i className="dn-t-can" />Cancelado</span>
        <span><i className="dn-t-neutral" />Contratación cancelada</span>
        <span><i className="dn-cal-warn">!</i>Calendar por revisar</span>
      </div>

      <DonnieModal open={!!open} id="dn-cal-day" role="dialog" className="dn-cal-modal" icon="calendar" dismissOnOverlay closeLabel="Cerrar"
        title={open === 'sin-fecha' ? 'Servicios sin fecha' : open ? dayTitle(open) : ''} onCancel={() => setOpen(null)}>
        <DayList items={openItems} onOpen={go} />
      </DonnieModal>
    </section>
  )
}
