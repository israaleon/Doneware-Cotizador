// lib/fiscalData.js — captura fiscal compartida del cliente (Clientes y Cotizador). Funciones puras, sin red ni estado.
//
// Tipo de persona: la interfaz muestra «Persona» y «Empresa». El dato existente `clients.kind` ('persona' | 'empresa') es el valor canónico;
// `clients.person_type` (PERSFIS / PERFACEM / PERSMOR) es el código previsto, opcional, y conserva su significado:
//   PERSFIS y PERFACEM → Persona · PERSMOR → Empresa.
// Nunca se deduce PERFACEM ni ningún código a partir del RFC, y un código existente no se reemplaza sin que la persona cambie el tipo.
//
// Régimen fiscal: catálogo c_RegimenFiscal del SAT (CFDI 4.0, catálogos publicados el 2026-12-04, hoja c_RegimenFiscal, vigencia desde 2022-01-01
// y sin fecha de fin para ninguna de estas claves). Se guarda solo la clave de tres dígitos. Aplicabilidad = columnas «Física» / «Moral» del catálogo.
// Que una clave aplique al tipo de persona NO significa que la persona cumpla los requisitos del régimen: es solo compatibilidad de captura.

export const PERSON_KINDS = [
  { value: 'persona', label: 'Persona' },
  { value: 'empresa', label: 'Empresa' },
]
export const KIND_LABELS = { persona: 'Persona', empresa: 'Empresa' }

export const PERSON_TYPE_CODES = {
  PERSFIS: { kind: 'persona', label: 'Persona física' },
  PERFACEM: { kind: 'persona', label: 'Persona física con actividad empresarial' },
  PERSMOR: { kind: 'empresa', label: 'Persona moral' },
}
export const DEFAULT_CODE_BY_KIND = { persona: 'PERSFIS', empresa: 'PERSMOR' }

// Catálogo completo de las claves que ofrece la interfaz (orden de presentación). `kinds`: tipos a los que aplica según el catálogo del SAT.
export const REGIMENES = [
  { clave: '605', descripcion: 'Sueldos y Salarios e Ingresos Asimilados a Salarios', kinds: ['persona'] },
  { clave: '606', descripcion: 'Arrendamiento', kinds: ['persona'] },
  { clave: '612', descripcion: 'Personas Físicas con Actividades Empresariales y Profesionales', kinds: ['persona'] },
  { clave: '621', descripcion: 'Incorporación Fiscal', kinds: ['persona'], historico: true },
  { clave: '625', descripcion: 'Régimen de las Actividades Empresariales con ingresos a través de Plataformas Tecnológicas', kinds: ['persona'] },
  { clave: '626', descripcion: 'Régimen Simplificado de Confianza', kinds: ['persona', 'empresa'] },
  { clave: '601', descripcion: 'General de Ley Personas Morales', kinds: ['empresa'] },
  { clave: '603', descripcion: 'Personas Morales con Fines no Lucrativos', kinds: ['empresa'] },
  { clave: '620', descripcion: 'Sociedades Cooperativas de Producción que optan por diferir sus ingresos', kinds: ['empresa'] },
  { clave: '622', descripcion: 'Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras', kinds: ['empresa'] },
  { clave: '623', descripcion: 'Opcional para Grupos de Sociedades', kinds: ['empresa'] },
]
// Orden pedido por tipo.
const ORDER = {
  persona: ['605', '612', '626', '606', '625', '621'],
  empresa: ['601', '603', '626', '620', '622', '623'],
}
const BY_CLAVE = Object.fromEntries(REGIMENES.map((r) => [r.clave, r]))

export const regimenLabel = (r) => `${r.clave} · ${r.descripcion}`
// Entrada del catálogo por clave de tres dígitos (undefined si no existe).
export const regimenByClave = (clave) => BY_CLAVE[clave]
export const normalizeKind = (v) => (v === 'persona' || v === 'empresa' ? v : '')

// Tipo efectivo a partir de una fila de cliente (o de un fragmento con kind / person_type): prevalece el código si existe; si no, `kind`; si no, ''.
export function effectiveKind(c) {
  if (!c) return ''
  const code = PERSON_TYPE_CODES[c.person_type]
  if (code) return code.kind
  return normalizeKind(c.kind)
}

// Opciones de régimen para un tipo; sin tipo, ninguna (el selector se deshabilita hasta elegir Persona o Empresa).
export function regimenOptions(kind) {
  const k = normalizeKind(kind)
  return k ? ORDER[k].map((c) => BY_CLAVE[c]) : []
}

export function isRegimenCompatible(clave, kind) {
  const r = BY_CLAVE[clave]
  const k = normalizeKind(kind)
  return !!r && !!k && r.kinds.includes(k)
}

// Valor guardado → { clave, known, text }. «known»: la clave existe en el catálogo ofrecido. Un valor histórico libre (p. ej. «Régimen General»)
// no se interpreta ni se reemplaza: queda como `text` hasta que la persona elija otro.
export function parseRegimen(stored) {
  const text = String(stored ?? '').trim()
  if (!text) return { clave: '', known: false, text: '' }
  const m = /^(\d{3})(?![\dA-Za-z])/.exec(text)
  if (m && BY_CLAVE[m[1]]) return { clave: m[1], known: true, text }
  return { clave: '', known: false, text }
}

// Mensaje junto al campo cuando el régimen elegido no corresponde al tipo; '' si todo está bien o no hay nada que decir.
export function regimenIssue(stored, kind) {
  const p = parseRegimen(stored)
  const k = normalizeKind(kind)
  if (!p.text) return ''
  if (!p.known) return `El valor guardado «${p.text}» no es una clave del catálogo del SAT. Elige un régimen de la lista o déjalo sin especificar.`
  if (!k) return ''
  if (!isRegimenCompatible(p.clave, k)) {
    const who = k === 'persona' ? 'Persona' : 'Empresa'
    return `El régimen ${p.clave} (${BY_CLAVE[p.clave].descripcion}) no aplica a ${who}. Elige otro régimen.`
  }
  return ''
}

// ---------- RFC ----------
export const RFC_LENGTH = { persona: 13, empresa: 12 }
export const normalizeRfc = (v) => String(v ?? '').trim().toUpperCase()

// Valida longitud según el tipo. Sin tipo, acepta 12 o 13. Esto NO consulta ni verifica nada ante el SAT.
export function rfcIssue(rfc, kind) {
  const v = normalizeRfc(rfc)
  if (!v) return ''
  const k = normalizeKind(kind)
  if (k) {
    const n = RFC_LENGTH[k]
    return v.length === n ? '' : `El RFC de ${k === 'persona' ? 'Persona' : 'Empresa'} debe tener ${n} caracteres (tiene ${v.length}).`
  }
  return v.length === 12 || v.length === 13 ? '' : `El RFC debe tener 12 (Empresa) o 13 (Persona) caracteres (tiene ${v.length}).`
}

// ---------- Código person_type al guardar ----------
// Mantiene el código existente si su grupo coincide con el tipo elegido; si la persona cambió de grupo, pasa al código por defecto del nuevo grupo;
// si no había código, no se inventa ninguno; si la persona dejó el tipo «Sin especificar», el código se limpia junto con el tipo.
export function personTypeForSave(existingCode, kind) {
  const k = normalizeKind(kind)
  const code = PERSON_TYPE_CODES[existingCode] ? existingCode : null
  if (!k || !code) return null
  return PERSON_TYPE_CODES[code].kind === k ? code : DEFAULT_CODE_BY_KIND[k]
}

// Columnas de `clients` que escribe la captura fiscal. `existingRow`: la fila actual (o null en un alta). person_type solo se incluye si la fila ya trae esa columna
// (esquema con la migración N3-H); en un alta nunca se inventa un código.
export function fiscalColumnsForSave(fiscal, existingRow = null) {
  const kind = normalizeKind(fiscal.kind)
  const cols = {
    kind: kind || null,
    razon_social: String(fiscal.razon_social ?? '').trim() || null,
    rfc: normalizeRfc(fiscal.rfc) || null,
    regimen_fiscal: String(fiscal.regimen_fiscal ?? '').trim() || null,
  }
  if (existingRow && Object.prototype.hasOwnProperty.call(existingRow, 'person_type')) cols.person_type = personTypeForSave(existingRow.person_type, kind)
  return cols
}

export const BLANK_FISCAL = { kind: '', razon_social: '', rfc: '', regimen_fiscal: '' }

// Valores de formulario a partir de una fila de `clients`: el tipo sale del código o de `kind`; nada se completa por inferencia.
export function fiscalFormFrom(row) {
  return {
    kind: effectiveKind(row),
    razon_social: row?.razon_social || '',
    rfc: row?.rfc || '',
    regimen_fiscal: row?.regimen_fiscal || '',
  }
}

// ---------- Bloque fiscal de un formulario ----------
// fiscal = { kind, razon_social, rfc, regimen_fiscal } (cadenas). `original`: valores guardados antes de editar (o null en un alta).
// Solo bloquea lo que la edición introduce: un RFC o un régimen históricos que no se tocaron no impiden guardar otros cambios (se muestran como aviso);
// si se modifica el RFC, el régimen o el tipo de persona, se valida contra el tipo elegido.
export function validateFiscal(fiscal, original = null) {
  const errors = {}
  const kind = normalizeKind(fiscal.kind)
  const rfc = normalizeRfc(fiscal.rfc)
  const reg = String(fiscal.regimen_fiscal ?? '').trim()
  const kindChanged = original ? normalizeKind(original.kind) !== kind : true
  const rfcTouched = !original || rfc !== normalizeRfc(original.rfc)
  const regTouched = !original || reg !== String(original.regimen_fiscal ?? '').trim()
  const rfcI = rfcIssue(rfc, kind)
  if (rfcI && (rfcTouched || kindChanged)) errors.rfc = rfcI
  const regI = regimenIssue(reg, kind)
  if (regI && (regTouched || kindChanged)) errors.regimen_fiscal = regI
  return errors
}

// Avisos que no bloquean (historial): RFC de longitud distinta o régimen sin clave reconocida que no se modificó.
export function fiscalWarnings(fiscal, original) {
  const w = {}
  const errs = validateFiscal(fiscal, original)
  const rfcI = rfcIssue(fiscal.rfc, fiscal.kind)
  if (rfcI && !errs.rfc) w.rfc = `${rfcI} Es un dato anterior; se conserva hasta que lo cambies.`
  const regI = regimenIssue(fiscal.regimen_fiscal, fiscal.kind)
  if (regI && !errs.regimen_fiscal) w.regimen_fiscal = regI
  return w
}
