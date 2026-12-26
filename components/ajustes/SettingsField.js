// components/ajustes/SettingsField.js — N3-K1: piezas compartidas de las secciones de Ajustes (campo con etiqueta, error, aviso y marca «Sin guardar»;
// bloque «¿A qué afecta?»).
'use client'
import { useLayoutEffect, useRef, useState } from 'react'
import { fieldByKey, fieldWarning, phoneEdit, phonePaste, same } from '@/lib/settingsForm'

export const fieldId = (key) => `cfg-${key.replace(/\./g, '-')}`

export function SettingsField({ name, ctx, label, rows, placeholder, hint, inputMode, type = 'text', autoComplete = 'off', note = '', inputProps }) {
  const field = fieldByKey(name)
  if (!field || !(name in ctx.form)) return null
  const id = fieldId(name)
  const value = ctx.form[name]
  const dirty = !same(name, ctx.base[name], value)
  const error = ctx.errors[name] || ''
  const warning = error ? '' : fieldWarning(name, value)
  const described = [error && `${id}-err`, note && `${id}-note`, warning && `${id}-warn`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined
  const common = {
    id, value, placeholder, autoComplete, 'data-key': name,
    'aria-invalid': error ? true : undefined, 'aria-describedby': described, 'aria-required': field.required ? true : undefined,
    onChange: (e) => ctx.set(name, e.target.value),
    ...inputProps,
  }
  return (
    <div className="dn-cfg-field" data-dirty={dirty ? '1' : undefined}>
      <label htmlFor={id}>
        <span>{label || field.label}</span>
        {dirty && <span className="dn-cfg-mark">Sin guardar</span>}
      </label>
      {field.multiline ? <textarea {...common} rows={rows || 4} /> : <input {...common} type={type} inputMode={inputMode} />}
      {hint && <p className="dn-cfg-hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p className="dn-cfg-error" id={`${id}-err`} role="alert">{error}</p>}
      {note && <p className="dn-cfg-warn" id={`${id}-note`} role="status">{note}</p>}
      {warning && <p className="dn-cfg-warn" id={`${id}-warn`}>{warning}</p>}
    </div>
  )
}

// Teléfono: teclado numérico en móvil y solo dígitos, al escribir y al pegar (reglas en lib/settingsForm.js).
export function PhoneField({ name, ctx }) {
  const [note, setNote] = useState('')
  const value = ctx.form[name] ?? ''
  const take = (result) => { setNote(result.note); if (result.value !== value) ctx.set(name, result.value) }
  return (
    <SettingsField
      name={name} ctx={ctx} type="tel" inputMode="numeric" autoComplete="tel-national" note={note}
      inputProps={{
        onChange: (e) => take(phoneEdit(value, e.target.value)),
        onPaste: (e) => { e.preventDefault(); take(phonePaste(value, e.clipboardData.getData('text'), e.target.selectionStart ?? value.length, e.target.selectionEnd ?? value.length)) },
        onBlur: () => setNote(''),
      }}
    />
  )
}

// Entra con la sección y vuelve a moverse si cambia lo que dice (el destello y la cascada de la lista van en app/donnie-config.css).
export function Affects({ children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const box = ref.current
    box.setAttribute('data-anim', 'in')
    if (typeof MutationObserver === 'undefined') return undefined
    const mo = new MutationObserver(() => {
      box.removeAttribute('data-anim')
      box.getBoundingClientRect() // obliga a recalcular el estilo para que la animación reinicie (una lectura suelta la elimina el compilador)
      box.setAttribute('data-anim', 'change')
    })
    mo.observe(box, { childList: true, subtree: true, characterData: true }) // los atributos no: no se dispara a sí mismo
    return () => mo.disconnect()
  }, [])
  return (
    <div className="dn-cfg-affects" data-testid="affects" ref={ref}>
      <b>¿A qué afecta?</b>
      {children}
    </div>
  )
}
