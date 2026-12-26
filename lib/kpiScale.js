// lib/kpiScale.js — escala VISUAL de las barras del resumen de Inicio y avance del contador (lógica pura, sin React).
// La barra no es un porcentaje de nada: solo da una idea del tamaño del conteo. El número mostrado es siempre el conteo real.
//   conteo 0–100       → la barra llena equivale a 100
//   conteo 101–1000    → equivale a 1000
//   conteo mayor a 1000 → equivale a 100000 (y nunca pasa del 100 % del ancho)
export const COUNT_MS = 900

const clean = (n) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : 0)

export function barMax(count) {
  const n = clean(count)
  if (n <= 100) return 100
  if (n <= 1000) return 1000
  return 100000
}

// Ancho (0–1) de la barra cuando el contador va en `shown` y el conteo real es `total`: la escala la decide el total, así barra y número crecen juntos.
export function barWidth(shown, total) {
  return Math.min(1, clean(shown) / barMax(total))
}

// Valor del contador en el instante `elapsed` (ms): arranca en 0, frena al final y termina exactamente en el conteo real.
export function countAt(total, elapsed, duration = COUNT_MS) {
  const n = Math.floor(clean(total))
  const t = duration > 0 ? Math.min(1, Math.max(0, elapsed / duration)) : 1
  return t >= 1 ? n : Math.round(n * (1 - (1 - t) ** 3))
}

export const formatCount = (n) => Math.floor(clean(n)).toLocaleString('es-MX')
