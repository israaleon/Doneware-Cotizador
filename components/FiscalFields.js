// components/FiscalFields.js — captura fiscal del cliente: Tipo de persona, Razón social, RFC y Régimen fiscal.
// La usan la ficha de Clientes y el formulario del Cotizador, con las mismas opciones y validaciones (lib/fiscalData.js).
// No guarda nada: recibe los valores y avisa cada cambio con onChange(parche). Los errores del RFC se muestran al salir del campo o al intentar guardar;
// los del régimen, en cuanto no corresponde al tipo elegido. Nunca asigna un régimen ni un tipo por su cuenta.
'use client'
import { useState } from 'react'
import { PERSON_KINDS, normalizeRfc, regimenOptions, regimenLabel, parseRegimen, validateFiscal, fiscalWarnings, normalizeKind } from '../lib/fiscalData'

export default function FiscalFields({ value, original = null, onChange, idPrefix = 'fx', submitted = false, rows = false, disabled = false }) {
  const [rfcTouched, setRfcTouched] = useState(false)
  const kind = normalizeKind(value.kind)
  const errors = validateFiscal(value, original)
  const warns = fiscalWarnings(value, original)
  const rfcMsg = (rfcTouched || submitted) ? errors.rfc : ''
  const rfcWarn = !errors.rfc ? warns.rfc : ''
  const regMsg = errors.regimen_fiscal || ''
  const regWarn = !regMsg ? warns.regimen_fiscal : ''
  const options = regimenOptions(kind)
  const current = String(value.regimen_fiscal ?? '').trim()
  const parsed = parseRegimen(current)
  const inList = !!current && options.some((o) => o.clave === parsed.clave) && parsed.known
  const extra = current && !inList ? current : null
  const regSelected = inList ? parsed.clave : (extra ?? '')
  const rfcLen = kind === 'persona' ? 13 : kind === 'empresa' ? 12 : 13
  const rfcId = `${idPrefix}-rfc`, regId = `${idPrefix}-reg`, kindId = `${idPrefix}-kind`

  const kindField = (
    <div className="field" key="kind">
      <label htmlFor={kindId}>Tipo de persona</label>
      <select id={kindId} data-testid="fiscal-kind" value={kind} disabled={disabled} onChange={(e) => onChange({ kind: e.target.value })}>
        <option value="">Sin especificar</option>
        {PERSON_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
      </select>
    </div>
  )
  const rsField = (
    <div className="field" key="rs">
      <label htmlFor={`${idPrefix}-rs`}>Razón social</label>
      <input id={`${idPrefix}-rs`} data-testid="fiscal-rs" value={value.razon_social ?? ''} disabled={disabled} onChange={(e) => onChange({ razon_social: e.target.value })} autoComplete="off" />
    </div>
  )
  const rfcField = (
    <div className="field" key="rfc">
      <label htmlFor={rfcId}>RFC</label>
      <input
        id={rfcId} data-vf="rfc" data-testid="fiscal-rfc" value={value.rfc ?? ''} disabled={disabled} autoComplete="off" spellCheck={false} autoCapitalize="characters"
        className={rfcMsg ? 'input-error' : ''} aria-invalid={rfcMsg ? true : undefined} aria-describedby={rfcMsg || rfcWarn ? `${rfcId}-m` : undefined}
        placeholder={kind ? `${rfcLen} caracteres` : '12 o 13 caracteres'}
        onChange={(e) => onChange({ rfc: e.target.value.toUpperCase() })}
        onBlur={() => { setRfcTouched(true); const n = normalizeRfc(value.rfc); if (n !== (value.rfc ?? '')) onChange({ rfc: n }) }}
      />
      {rfcMsg && <div className="fielderr" id={`${rfcId}-m`} role="alert" data-testid="fiscal-rfc-error">{rfcMsg}</div>}
      {!rfcMsg && rfcWarn && <div className="helptext" id={`${rfcId}-m`} data-testid="fiscal-rfc-warn">{rfcWarn}</div>}
      {!rfcMsg && !rfcWarn && <div className="helptext dn-fx-hint">Solo se revisa la longitud; no se consulta al SAT.</div>}
    </div>
  )
  const regField = (
    <div className="field" key="reg">
      <label htmlFor={regId}>Régimen fiscal</label>
      <select
        id={regId} data-vf="regimen_fiscal" data-testid="fiscal-reg" value={regSelected} disabled={disabled || (!kind && !current)}
        className={regMsg ? 'input-error' : ''} aria-invalid={regMsg ? true : undefined} aria-describedby={regMsg || regWarn || parsed.clave === '621' ? `${regId}-m` : undefined}
        onChange={(e) => onChange({ regimen_fiscal: e.target.value })}
      >
        <option value="">{kind ? 'Sin especificar' : 'Elige primero el tipo de persona'}</option>
        {options.map((o) => <option key={o.clave} value={o.clave}>{regimenLabel(o)}</option>)}
        {extra && <option value={extra}>{parsed.known ? `${regimenLabel(options.find((o) => o.clave === parsed.clave) || { clave: parsed.clave, descripcion: '' })} — no aplica a este tipo` : `${extra} — valor anterior`}</option>}
      </select>
      {regMsg && <div className="fielderr" id={`${regId}-m`} role="alert" data-testid="fiscal-reg-error">{regMsg}</div>}
      {!regMsg && regWarn && <div className="helptext" id={`${regId}-m`} data-testid="fiscal-reg-warn">{regWarn}</div>}
      {!regMsg && !regWarn && parsed.known && parsed.clave === '621' && (
        <div className="helptext" id={`${regId}-m`} data-testid="fiscal-reg-621">El Régimen de Incorporación Fiscal se derogó de la Ley del ISR en 2022, aunque el SAT aún lo lista en su catálogo. Confirma el dato con el cliente.</div>
      )}
    </div>
  )

  if (rows) return (<><div className="fieldrow">{kindField}{rsField}</div><div className="fieldrow">{rfcField}{regField}</div></>)
  return (<>{kindField}{rsField}{rfcField}{regField}</>)
}
