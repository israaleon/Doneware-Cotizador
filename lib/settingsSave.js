// lib/settingsSave.js — N3-K1: guardado seguro de app_config (fila única compartida por el equipo). El cliente de Supabase se recibe: se prueba sin red.
// Orden: 1) leer la fila vigente · 2) si otra sesión cambió algo de lo que se va a guardar, devolver el conflicto SIN escribir · 3) escribir SOLO las
// columnas cambiadas, con la condición de que sigan como se acaban de leer (un cambio intermedio hace que no se actualice ninguna fila y se vuelve a 1).
// La condición viaja en la dirección de la petición, que tiene tamaño limitado: un texto muy largo queda fuera de ella y para él solo protege la
// lectura previa (ventana de milisegundos). Cerrar esa ventana necesita SQL (ver la propuesta en el informe de N3-K1).
import { buildPatch, findConflicts, readValue, same } from './settingsForm'

export const GUARD_BUDGET = 8000 // caracteres codificados de condiciones por petición

export const SAVE_ERRORS = {
  read: 'No se pudieron leer los ajustes vigentes, así que no se guardó nada. Lo que escribiste sigue en pantalla.',
  write: 'No se pudo confirmar el guardado. Lo que escribiste sigue en pantalla: pulsa «Guardar» otra vez (si ya se había guardado, no se repite).',
  rejected: 'La base no aceptó el cambio y no se guardó nada. Recarga la página y vuelve a intentarlo.',
}

export async function readConfig(db) {
  try {
    const { data, error } = await db.from('app_config').select('*').eq('id', 1).single()
    return error || !data ? { ok: false, message: error?.message || '' } : { ok: true, row: data }
  } catch (e) {
    return { ok: false, message: e?.message || '' }
  }
}

const filterText = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v))

// Condiciones «la columna sigue valiendo lo que leí», de la más corta a la más larga hasta agotar el presupuesto.
export function guardFilters(fresh, columns, budget = GUARD_BUDGET) {
  const filters = []
  const unguarded = []
  let used = 0
  const list = columns.map((c) => ({ column: c, value: fresh[c] ?? null }))
    .map((x) => ({ ...x, size: x.value === null ? 8 : encodeURIComponent(filterText(x.value)).length }))
    .sort((a, b) => a.size - b.size)
  for (const x of list) {
    if (used + x.size > budget) { unguarded.push(x.column); continue }
    used += x.size
    filters.push(x.value === null ? { op: 'is', column: x.column, value: null } : { op: 'eq', column: x.column, value: filterText(x.value) })
  }
  return { filters, unguarded }
}

// Escritura condicionada: solo si las columnas siguen como se leyeron (la usan también el reinicio y el logotipo).
export async function updateIfUnchanged(db, patch, fresh) {
  const { filters, unguarded } = guardFilters(fresh, Object.keys(patch))
  let query = db.from('app_config').update(patch).eq('id', 1)
  for (const f of filters) query = query[f.op](f.column, f.value)
  try {
    const { data, error } = await query.select()
    if (error) return { error: error.message || 'error', unguarded }
    return { rows: data || [], unguarded }
  } catch (e) {
    return { error: e?.message || 'error', unguarded }
  }
}

// → { status:'ok', row, written } | { status:'conflict', conflicts, row } | { status:'error', stage, message }
export async function saveSettings({ db, base, form, keys, seen = {} }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await readConfig(db)
    if (!current.ok) return { status: 'error', stage: 'read', message: SAVE_ERRORS.read }
    const fresh = current.row
    const conflicts = findConflicts(base, fresh, form, keys, seen)
    if (conflicts.length) return { status: 'conflict', conflicts, row: fresh }
    const pending = keys.filter((k) => !same(k, readValue(fresh, k), form[k]))
    if (!pending.length) return { status: 'ok', row: fresh, written: [] }
    const patch = buildPatch(fresh, form, pending)
    const res = await updateIfUnchanged(db, patch, fresh)
    if (res.error) return { status: 'error', stage: 'write', message: SAVE_ERRORS.write, detail: res.error }
    if (res.rows.length) return { status: 'ok', row: res.rows[0], written: pending, unguarded: res.unguarded }
  }
  return { status: 'error', stage: 'write', message: SAVE_ERRORS.rejected }
}

// ---------- Logo (se guarda al momento) ----------
export const LOGO_SAVE_ERRORS = {
  read: 'No se pudieron leer los ajustes vigentes, así que no se subió el logotipo. El logotipo actual sigue igual.',
  upload: 'No se pudo subir el archivo. El logotipo actual sigue igual.',
  check: 'El archivo se subió, pero no se pudo comprobar que sirva para el PDF. El logotipo actual sigue igual.',
  write: 'El archivo se subió, pero no se pudo confirmar que quedara guardado. Recarga para ver cuál logotipo está vigente.',
}

// expected: el logo que la persona tiene a la vista (o el ajeno que ya vio y decidió reemplazar). upload(path) sube y devuelve la URL pública;
// verify(url) confirma que la URL entregada se puede usar en el PDF, igual que hará la publicación.
export async function saveLogo({ db, expected, path, upload, verify }) {
  const current = await readConfig(db)
  if (!current.ok) return { status: 'error', message: LOGO_SAVE_ERRORS.read }
  const before = current.row.logo_url || ''
  if (before !== (expected || '')) return { status: 'conflict', row: current.row, theirs: before }
  let url
  try { url = await upload(path) } catch (e) { return { status: 'error', message: `${LOGO_SAVE_ERRORS.upload}${e?.message ? ` (${e.message})` : ''}` } }
  let usable = false
  try { usable = await verify(url) } catch { usable = false }
  if (!usable) return { status: 'error', message: LOGO_SAVE_ERRORS.check }
  const res = await updateIfUnchanged(db, { logo_url: url }, current.row)
  if (res.error) return { status: 'error', message: LOGO_SAVE_ERRORS.write }
  if (res.rows.length) return { status: 'ok', row: res.rows[0] }
  const after = await readConfig(db)
  if (after.ok && (after.row.logo_url || '') !== before) return { status: 'conflict', row: after.row, theirs: after.row.logo_url || '' }
  return { status: 'error', message: SAVE_ERRORS.rejected }
}
