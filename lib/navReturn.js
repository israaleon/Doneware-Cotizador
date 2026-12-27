// lib/navReturn.js
// N3-J (ajuste 1) — «Regresar» desde los flujos de servicio (alta, detalle, edición) a la pantalla de origen (Agenda o Mis cotizaciones) recuperando
// filtros y posición de la lista. Solo navegador (sessionStorage de ESTA pestaña); no guarda nada en la base ni sale de la sesión.
//
// Cómo funciona:
//  · Cada lista guarda una «vista» (filtros + scroll) bajo su ruta y, al desmontarse, anota que es el ORIGEN más reciente (saveView / setOrigin).
//  · Un listener global de `popstate` (Atrás del navegador o router.back()) anota la hora (markPop).
//  · Al montarse, la lista restaura su vista SOLO si llegó por un «volver» reciente (shouldRestore): entrar por el menú empieza limpio.
//  · «Regresar» usa router.back() si hay un origen conocido (así el navegador devuelve la posición) o, si no, va a la lista por defecto.
// Todo está en try/catch: sin sessionStorage (modo privado estricto) simplemente no se restaura nada.

const VIEW_PREFIX = 'dn-view:'
const ORIGIN_KEY = 'dn-origin'
const POP_KEY = 'dn-pop'
const POP_WINDOW_MS = 4000
const VIEW_TTL_MS = 30 * 60 * 1000

const store = () => { try { return typeof window !== 'undefined' ? window.sessionStorage : null } catch { return null } }

// Vista = { ...estado serializable, scrollY, savedAt }. `key` = ruta + consulta de la lista (p. ej. '/servicios?quoteId=…').
export function saveView(key, state) {
  const s = store(); if (!s) return
  try { s.setItem(VIEW_PREFIX + key, JSON.stringify({ ...state, savedAt: Date.now() })) } catch { /* cuota llena */ }
}
export function loadView(key) {
  const s = store(); if (!s) return null
  try {
    const v = JSON.parse(s.getItem(VIEW_PREFIX + key) || 'null')
    return v && Date.now() - v.savedAt < VIEW_TTL_MS ? v : null
  } catch { return null }
}

// La lista se desmonta rumbo a un servicio: es el origen al que «Regresar» debe volver.
export function setOrigin(path) {
  const s = store(); if (!s) return
  try { s.setItem(ORIGIN_KEY, JSON.stringify({ path, at: Date.now() })) } catch { /* sin almacenamiento */ }
}
export function getOrigin() {
  const s = store(); if (!s) return null
  try {
    const o = JSON.parse(s.getItem(ORIGIN_KEY) || 'null')
    return o && Date.now() - o.at < VIEW_TTL_MS ? o.path : null
  } catch { return null }
}

// Se instala una sola vez (en el marco de la app).
export function markPop() {
  const s = store(); if (!s) return
  try { s.setItem(POP_KEY, String(Date.now())) } catch { /* sin almacenamiento */ }
}
// ¿La pantalla actual se abrió por un «volver» (Atrás / router.back) hace un instante? El aviso se CONSUME al leerlo: cada «volver» restaura una sola vez
// y entrar después por el menú empieza limpio.
export function shouldRestore() {
  const s = store(); if (!s) return false
  try {
    const at = Number(s.getItem(POP_KEY) || 0)
    s.removeItem(POP_KEY)
    return Date.now() - at < POP_WINDOW_MS
  } catch { return false }
}

// Ruta anterior y actual DENTRO de esta carga de la app (en memoria: una recarga o un acceso directo la dejan vacía, y entonces se usa el origen guardado).
let prevPath = null
let curPath = null
export function trackPath(path) {
  if (path === curPath) return
  // El alta que se guarda hace router.replace al detalle: esa entrada sustituye a la del formulario, así que la ruta anterior sigue siendo la lista.
  if (curPath === '/servicios/nuevo' && path.startsWith('/servicios/')) { curPath = path; return }
  prevPath = curPath
  curPath = path
}
const isListPath = (p) => p === '/servicios' || p === '/historial' || p === '/negocio' // también «Mi negocio», desde su detalle

// ¿A dónde vuelve «Regresar»? 'back' = router.back() SOLO si la pantalla anterior de esta sesión es Agenda, Mis cotizaciones o Mi negocio (así el navegador devuelve la
// posición); si no (acceso directo, recarga, venir del menú), a la lista de origen guardada o a la Agenda.
export function returnPlan(fallback = '/servicios') {
  if (isListPath(prevPath) && typeof window !== 'undefined' && window.history.length > 1) return { kind: 'back', origin: prevPath }
  return { kind: 'push', path: getOrigin() || fallback }
}
export function goReturn(router, fallback = '/servicios') {
  const plan = returnPlan(fallback)
  if (plan.kind === 'back') router.back()
  else router.push(plan.path)
}
