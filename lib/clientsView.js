// lib/clientsView.js — rediseño de Clientes (ronda Donnie): lógica PURA de la lista (sin React, sin red).
// No introduce reglas de negocio: la búsqueda es la MISMA de siempre (nombre + teléfono + correo, sin distinguir mayúsculas, «contiene»); el estado
// activo/inactivo y «solo favoritos» filtran igual que antes. Lo único nuevo es que el estado se filtra aquí (con todos los clientes cargados) para poder
// mostrar contadores veraces en los chips, y las iniciales del avatar.

import { effectiveKind, KIND_LABELS, PERSON_TYPE_CODES } from './fiscalData'

// Orden de los chips y filtro inicial: «Todos», «Activos», «Inactivos».
export const STATUS_FILTERS = [
  { value: 'all', label: 'Todos' },
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'Inactivos' },
]
export const DEFAULT_STATUS = 'all'

// Filtro independiente «Tipo de persona»: Todos (incluye a quien no tiene tipo) · Persona · Empresa. Se combina con el estado, la búsqueda y los favoritos.
export const TYPE_FILTERS = [
  { value: 'all', label: 'Todos' },
  { value: 'persona', label: 'Persona' },
  { value: 'empresa', label: 'Empresa' },
]
export const DEFAULT_TYPE = 'all'
export function matchesType(c, type) {
  if (type === 'persona' || type === 'empresa') return effectiveKind(c) === type
  return true
}

// Misma expresión que la pantalla anterior (`${c.name} ${c.phone} ${c.email}`): se conserva tal cual, incluida la manera de tratar campos vacíos.
export function matchesSearch(c, text) {
  const t = String(text == null ? '' : text).trim().toLowerCase()
  if (!t) return true
  return `${c.name} ${c.phone} ${c.email}`.toLowerCase().includes(t)
}

export function matchesStatus(c, status) {
  if (status === 'active') return c.active === true
  if (status === 'inactive') return c.active === false
  return true
}

export function filterClients({ clients, text = '', status = DEFAULT_STATUS, type = DEFAULT_TYPE, onlyFavorites = false, favoriteIds = new Set() }) {
  return clients.filter((c) => matchesStatus(c, status) && matchesType(c, type) && matchesSearch(c, text) && (!onlyFavorites || favoriteIds.has(c.id)))
}

// Contadores de los chips = lo que mostraría cada chip con el resto de filtros activos (nunca un conteo distinto al de la lista).
export function statusCounts({ clients, text, type = DEFAULT_TYPE, onlyFavorites, favoriteIds }) {
  return Object.fromEntries(STATUS_FILTERS.map((f) => [f.value, filterClients({ clients, text, status: f.value, type, onlyFavorites, favoriteIds }).length]))
}
export function typeCounts({ clients, text, status = DEFAULT_STATUS, onlyFavorites, favoriteIds }) {
  return Object.fromEntries(TYPE_FILTERS.map((f) => [f.value, filterClients({ clients, text, status, type: f.value, onlyFavorites, favoriteIds }).length]))
}

// Iniciales del avatar: primera letra de las dos primeras palabras (mayúsculas). Sin nombre → «?».
export function initials(name) {
  const words = Array.from(String(name == null ? '' : name).trim()).join('').split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  return words.slice(0, 2).map((w) => Array.from(w)[0].toUpperCase()).join('')
}

// Texto de contacto de una fila: teléfono y correo tal cual están guardados (el espejo de clients.*); vacío → null para mostrar «Sin …».
export const orNull = (v) => (v == null || String(v).trim() === '' ? null : String(v))

// ---- Tipo de persona y razón social de la tarjeta ----
// La tarjeta muestra «Persona» o «Empresa» (lib/fiscalData.js: PERSFIS y PERFACEM → Persona, PERSMOR → Empresa; sin código se usa `kind`). El código previsto
// (`person_type`) viaja solo como dato y como ayuda (title). No se deduce nada del RFC y quien no tiene tipo queda sin chip.
export function personTypeOf(c) {
  const kind = effectiveKind(c)
  if (!kind) return null
  const raw = orNull(c && c.person_type)
  const code = raw ? raw.trim().toUpperCase() : ''
  const detail = PERSON_TYPE_CODES[code] ? PERSON_TYPE_CODES[code].label : ''
  return { kind, code, label: KIND_LABELS[kind], detail }
}
export function legalNameOf(c) {
  const v = orNull(c && c.razon_social)
  return v ? v.trim() : null
}
