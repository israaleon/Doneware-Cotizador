// lib/settingsImpact.js — N3-K1: al editar una cotización pendiente se aplican los Ajustes ACTUALES. Esto dice si, por el IVA de ahora, el total
// sale distinto del que saldría con el IVA guardado en la cotización, con los MISMOS conceptos y descuento (los cambios que la persona hizo en el
// formulario no cuentan como efecto de Ajustes). Pura: no lee ni escribe nada.
import { calcDocumentTotals } from './currency'

export function ivaTotalChange({ items, discountType, discountValue, currency, row, config }) {
  if (!row || !config) return null
  const prevApply = row.apply_iva ?? Number(row.iva) > 0
  const prevRate = Number(row.iva_rate ?? config.iva_rate) || 0
  const nextApply = !!config.apply_iva
  const nextRate = Number(config.iva_rate) || 0
  const before = calcDocumentTotals(items, discountType, discountValue, prevApply, prevRate, currency)
  const after = calcDocumentTotals(items, discountType, discountValue, nextApply, nextRate, currency)
  if (Math.round(before.total * 100) === Math.round(after.total * 100)) return null
  return { prevApply: !!prevApply, prevRate, nextApply, nextRate, totalWithPrev: before.total, totalWithNext: after.total }
}
