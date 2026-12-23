// lib/calendarGrid.js — N3-J: cuadrícula mensual de la «Vista calendario» de servicios. PURA: sin React, sin red.
// El mes es 'AAAA-MM'. Las fechas de la cuadrícula son de calendario; el día de cada servicio lo decide dayKey (lib/agendaView.js), es decir, la MISMA zona
// horaria que la lista (la del navegador mientras no se defina una zona de negocio).
import { daysOf } from './agendaView.js'

const pad = (n) => String(n).padStart(2, '0')

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`
}

// Semanas completas (domingo a sábado) que contienen el mes. Cada celda: { key: 'AAAA-MM-DD', day, inMonth }.
export function monthCells(month) {
  const [y, m] = month.split('-').map(Number)
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const total = Math.ceil((lead + length) / 7) * 7
  return Array.from({ length: total }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1, 1 - lead + i))
    const key = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
    return { key, day: d.getUTCDate(), inMonth: d.getUTCMonth() === m - 1 }
  })
}

// Map 'AAAA-MM-DD' → servicios que ocupan ese día (uno de varios días aparece en todos), ordenados por su inicio. Los que no tienen fecha no entran.
export function servicesByDay(services, tz) {
  const map = new Map()
  for (const s of services || []) {
    for (const k of daysOf(s.start_at, s.duration_minutes, tz)) {
      if (!map.has(k)) map.set(k, [])
      map.get(k).push(s)
    }
  }
  for (const list of map.values()) list.sort((a, b) => new Date(a.start_at) - new Date(b.start_at))
  return map
}
