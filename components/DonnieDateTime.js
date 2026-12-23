// components/DonnieDateTime.js — N3-J (ajuste 4): selector de fecha y hora con el estilo Donnie para los formularios de Agenda.
// Sustituye al <input type="datetime-local"> nativo SIN cambiar el contrato: `value` y `onChange` siguen usando el texto 'YYYY-MM-DDTHH:mm' (hora de
// CIUDAD DE MÉXICO, lib/businessTime.js; sin zona ni segundos) o '' si no hay fecha. La conversión a instante UTC la hace el formulario con ese mismo módulo.
// Las cuentas y los textos del selector son de calendario (se hacen en UTC), así no dependen de la zona del equipo.
// Teclado: Enter/Espacio abre; en el calendario ← → ↑ ↓ mueven el día, Inicio/Fin el principio/final de la semana, RePág/AvPág el mes (con Mayús, el año),
// Enter/Espacio elige; Escape cierra y devuelve el foco. Toque: botones de 40 px. En móvil (≤600 px) el panel se centra con fondo atenuado.
'use client'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import DonnieIcon from './DonnieIcon'
import { toBusinessInput } from '@/lib/businessTime'

const pad = (n) => String(n).padStart(2, '0')
const keyOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`            // m = 1..12
const DEFAULT_HOUR = 9
const WEEKDAYS = ['D', 'L', 'M', 'M', 'J', 'V', 'S']
const WEEKDAYS_FULL = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const QUICK = [[9, 0], [12, 0], [15, 0], [18, 0]]
const fmtTrigger = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const fmtMonth = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const fmtLong = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

// Fecha de calendario (y, mes 1..12, d) como Date en UTC: sirve para contar días sin que influya la zona del equipo.
const utc = (y, mo, d, h = 0, mi = 0) => new Date(Date.UTC(y, mo - 1, d, h, mi))
const ymd = (dt) => ({ y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate() })
const weekdayOf = (y, mo, d) => utc(y, mo, d).getUTCDay()

export function parseLocal(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value || '')
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number)
  const dt = utc(y, mo, d)
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? { y, mo, d, h, mi } : null
}
const compose = (y, mo, d, h, mi) => `${keyOf(y, mo, d)}T${pad(h)}:${pad(mi)}`
const addDays = (y, mo, d, n) => ymd(utc(y, mo, d + n))
const addMonths = (y, mo, d, n) => ymd(utc(y, mo + n, Math.min(d, utc(y, mo + n + 1, 0).getUTCDate())))
const reduced = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches

function monthCells(y, mo) {
  const first = weekdayOf(y, mo, 1)
  return Array.from({ length: 42 }, (_, i) => { const c = ymd(utc(y, mo, 1 - first + i)); return { ...c, out: c.mo !== mo } })
}

export default function DonnieDateTime({ id, value, onChange, invalid = false, describedBy, disabled = false, placeholder = 'Elegir fecha y hora' }) {
  const parsed = parseLocal(value)
  const [mounted, setMounted] = useState(false)
  const [shown, setShown] = useState(false)
  const [view, setView] = useState({ y: 0, mo: 0 })
  const [focusKey, setFocusKey] = useState('')
  const [draft, setDraft] = useState({ field: '', text: '' })
  const wrapRef = useRef(null)
  const panelRef = useRef(null)
  const triggerRef = useRef(null)
  const kbRef = useRef(false)          // el foco lo mueve el teclado dentro del calendario
  const closeTimer = useRef(0)
  const today = parseLocal(toBusinessInput(new Date())) // «hoy» en Ciudad de México
  const todayKey = keyOf(today.y, today.mo, today.d)
  const selKey = parsed ? keyOf(parsed.y, parsed.mo, parsed.d) : ''
  const hour24 = parsed ? parsed.h : DEFAULT_HOUR
  const minute = parsed ? parsed.mi : 0
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  const isPm = hour24 >= 12

  function open() {
    if (disabled || mounted) return
    clearTimeout(closeTimer.current)
    const base = parsed || today
    setView({ y: base.y, mo: base.mo })
    setFocusKey(keyOf(base.y, base.mo, base.d))
    setMounted(true)
    requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
  }
  function close(returnFocus = true) {
    if (!mounted) return
    setShown(false)
    setDraft({ field: '', text: '' })
    const done = () => { setMounted(false); if (returnFocus && triggerRef.current) triggerRef.current.focus() }
    if (reduced()) done(); else closeTimer.current = setTimeout(done, 170)
  }
  useEffect(() => () => clearTimeout(closeTimer.current), [])

  // Si el panel no cabe debajo del botón en la ventana, se abre hacia arriba (si hay lugar) o se acerca a la vista. Solo toca el DOM (no hay estado).
  useLayoutEffect(() => {
    const panel = panelRef.current, trig = triggerRef.current
    if (!mounted || !panel || !trig || window.innerWidth <= 600) return
    panel.removeAttribute('data-place')
    const pr = panel.getBoundingClientRect(), tr = trig.getBoundingClientRect()
    if (pr.bottom > window.innerHeight - 8) {
      if (tr.top - 8 - pr.height >= 8) panel.setAttribute('data-place', 'up')
      else panel.scrollIntoView({ block: 'nearest' })
    }
  }, [mounted, view.y, view.mo])

  // Al abrir, el foco entra al día elegido (o al de hoy).
  useEffect(() => {
    if (!shown || !panelRef.current) return
    const el = panelRef.current.querySelector(`[data-day="${focusKey}"]`)
    if (el && (kbRef.current || !panelRef.current.contains(document.activeElement))) el.focus({ preventScroll: true })
  }, [shown, focusKey])

  // Clic/toque fuera = cerrar (sin robar el foco).
  useEffect(() => {
    if (!mounted) return undefined
    const onDown = (e) => { if (wrapRef.current && (!wrapRef.current.contains(e.target) || (e.target.classList && e.target.classList.contains('dn-dt-back')))) close(false) }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  })

  function emit(y, mo, d, h, mi) { onChange(compose(y, mo, d, h, mi)) }
  function pickDay(c) {
    emit(c.y, c.mo, c.d, hour24, minute)
    setFocusKey(keyOf(c.y, c.mo, c.d))
    if (c.out) setView({ y: c.y, mo: c.mo })
  }
  function setTime(h, mi) {
    const base = parsed || today
    emit(base.y, base.mo, base.d, h, mi)
  }
  const to24 = (h12, pm) => (h12 % 12) + (pm ? 12 : 0)
  function commitField(field, text) {
    const n = parseInt(text, 10)
    if (Number.isFinite(n)) {
      if (field === 'h') { const h = Math.min(12, Math.max(1, n)); setTime(to24(h, isPm), minute) }
      else setTime(hour24, Math.min(59, Math.max(0, n)))
    }
    setDraft({ field: '', text: '' })
  }
  function step(field, delta) {
    if (field === 'h') setTime(to24(((hour12 - 1 + delta + 12) % 12) + 1, isPm), minute)
    else setTime(hour24, (minute + delta + 60) % 60)
  }

  function onGridKey(e) {
    const [y, mo, d] = focusKey.split('-').map(Number)
    let next = null
    if (e.key === 'ArrowLeft') next = addDays(y, mo, d, -1)
    else if (e.key === 'ArrowRight') next = addDays(y, mo, d, 1)
    else if (e.key === 'ArrowUp') next = addDays(y, mo, d, -7)
    else if (e.key === 'ArrowDown') next = addDays(y, mo, d, 7)
    else if (e.key === 'Home') next = addDays(y, mo, d, -weekdayOf(y, mo, d))
    else if (e.key === 'End') next = addDays(y, mo, d, 6 - weekdayOf(y, mo, d))
    else if (e.key === 'PageUp') next = addMonths(y, mo, d, e.shiftKey ? -12 : -1)
    else if (e.key === 'PageDown') next = addMonths(y, mo, d, e.shiftKey ? 12 : 1)
    if (!next) return
    e.preventDefault()
    kbRef.current = true
    setFocusKey(keyOf(next.y, next.mo, next.d))
    setView({ y: next.y, mo: next.mo })
  }
  function onPanelKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true) }
  }
  function shiftMonth(n) { const v = addMonths(view.y, view.mo, 1, n); setView({ y: v.y, mo: v.mo }); setFocusKey(keyOf(v.y, v.mo, 1)) }

  const label = parsed ? fmtTrigger.format(utc(parsed.y, parsed.mo, parsed.d, parsed.h, parsed.mi)) : ''
  const cells = mounted ? monthCells(view.y, view.mo) : []
  const draftOf = (field, shownText) => (draft.field === field ? draft.text : shownText)

  return (
    <div className="dn-dt" ref={wrapRef} data-open={mounted ? '1' : undefined}>
      <div className="dn-dt-row">
        <button ref={triggerRef} type="button" id={id} className="dn-dt-trigger" data-testid="dt-trigger" data-value={value || ''} data-invalid={invalid ? '1' : undefined}
          aria-haspopup="dialog" aria-expanded={mounted} aria-describedby={describedBy} disabled={disabled}
          onClick={() => (mounted ? close(false) : open())}>
          <DonnieIcon name="calendar" />
          <span className={label ? undefined : 'dn-dt-ph'}>{label || placeholder}</span>
        </button>
        {parsed && !disabled && (
          <button type="button" className="dn-dt-x" data-testid="dt-clear" aria-label="Quitar fecha y hora" title="Quitar fecha y hora" onClick={() => { onChange(''); if (mounted) close(true) }}>×</button>
        )}
      </div>
      {mounted && <div className="dn-dt-back" aria-hidden="true" data-shown={shown ? '1' : undefined} />}
      {mounted && (
        <div ref={panelRef} className="dn-dt-panel" role="dialog" aria-label="Elegir fecha y hora" data-testid="dt-panel" data-shown={shown ? '1' : undefined} onKeyDown={onPanelKey}>
          <div className="dn-dt-head">
            <button type="button" className="dn-dt-nav" aria-label="Mes anterior" data-testid="dt-prev" onClick={() => shiftMonth(-1)}><DonnieIcon name="left" /></button>
            <div className="dn-dt-title" aria-live="polite" data-testid="dt-title" data-month={`${view.y}-${pad(view.mo)}`}>{(() => { const t = fmtMonth.format(utc(view.y, view.mo, 1)); return t.charAt(0).toUpperCase() + t.slice(1) })()}</div>
            <button type="button" className="dn-dt-nav" aria-label="Mes siguiente" data-testid="dt-next" onClick={() => shiftMonth(1)}><DonnieIcon name="right" /></button>
          </div>
          <div className="dn-dt-grid" role="grid" aria-label={fmtMonth.format(utc(view.y, view.mo, 1))} onKeyDown={onGridKey} onFocus={() => { kbRef.current = false }}>
            <div className="dn-dt-wk" role="row">{WEEKDAYS.map((w, i) => <span key={i} role="columnheader" aria-label={WEEKDAYS_FULL[i]}>{w}</span>)}</div>
            {Array.from({ length: 6 }, (_, r) => (
              <div className="dn-dt-wr" role="row" key={r}>
                {cells.slice(r * 7, r * 7 + 7).map((c) => {
                  const k = keyOf(c.y, c.mo, c.d)
                  return (
                    <button key={k} type="button" role="gridcell" className="dn-dt-day" data-day={k} data-testid={`dt-day-${k}`} data-out={c.out ? '1' : undefined}
                      data-today={k === todayKey ? '1' : undefined} data-sel={k === selKey ? '1' : undefined} aria-selected={k === selKey} aria-current={k === todayKey ? 'date' : undefined}
                      aria-label={fmtLong.format(utc(c.y, c.mo, c.d))} tabIndex={k === focusKey ? 0 : -1} onClick={() => pickDay(c)}>{c.d}</button>
                  )
                })}
              </div>
            ))}
          </div>
          <div className="dn-dt-time" role="group" aria-label="Hora">
            <div className="dn-dt-spin">
              <button type="button" aria-label="Hora: restar" onClick={() => step('h', -1)}>−</button>
              <input inputMode="numeric" maxLength={2} aria-label="Hora" data-testid="dt-hour" value={draftOf('h', String(hour12))}
                onChange={(e) => setDraft({ field: 'h', text: e.target.value.replace(/\D/g, '').slice(0, 2) })} onBlur={(e) => commitField('h', e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitField('h', e.currentTarget.value) } else if (e.key === 'ArrowUp') { e.preventDefault(); step('h', 1) } else if (e.key === 'ArrowDown') { e.preventDefault(); step('h', -1) } }} />
              <button type="button" aria-label="Hora: sumar" onClick={() => step('h', 1)}>+</button>
            </div>
            <span className="dn-dt-colon" aria-hidden="true">:</span>
            <div className="dn-dt-spin">
              <button type="button" aria-label="Minutos: restar" onClick={() => step('m', -5)}>−</button>
              <input inputMode="numeric" maxLength={2} aria-label="Minutos" data-testid="dt-min" value={draftOf('m', pad(minute))}
                onChange={(e) => setDraft({ field: 'm', text: e.target.value.replace(/\D/g, '').slice(0, 2) })} onBlur={(e) => commitField('m', e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitField('m', e.currentTarget.value) } else if (e.key === 'ArrowUp') { e.preventDefault(); step('m', 1) } else if (e.key === 'ArrowDown') { e.preventDefault(); step('m', -1) } }} />
              <button type="button" aria-label="Minutos: sumar" onClick={() => step('m', 5)}>+</button>
            </div>
            <div className="dn-dt-ampm" role="group" aria-label="a. m. o p. m.">
              <button type="button" data-testid="dt-am" aria-pressed={!isPm} onClick={() => setTime(to24(hour12, false), minute)}>a. m.</button>
              <button type="button" data-testid="dt-pm" aria-pressed={isPm} onClick={() => setTime(to24(hour12, true), minute)}>p. m.</button>
            </div>
          </div>
          <div className="dn-dt-quick" role="group" aria-label="Horas frecuentes">
            {QUICK.map(([h, mi]) => (
              <button type="button" key={h} data-testid={`dt-q-${h}`} aria-pressed={parsed ? parsed.h === h && parsed.mi === mi : false} onClick={() => setTime(h, mi)}>
                {`${h % 12 === 0 ? 12 : h % 12}:${pad(mi)} ${h >= 12 ? 'p. m.' : 'a. m.'}`}
              </button>
            ))}
          </div>
          <div className="dn-dt-foot">
            <button type="button" className="dn-dt-link" data-testid="dt-today" onClick={() => pickDay({ ...today, out: false })}>Hoy</button>
            <button type="button" className="dn-dt-link" data-testid="dt-erase" onClick={() => { onChange(''); close(true) }}>Borrar</button>
            <button type="button" className="dn-h-btn dn-h-primary dn-dt-done" data-testid="dt-done" onClick={() => close(true)}>Listo</button>
          </div>
        </div>
      )}
    </div>
  )
}
