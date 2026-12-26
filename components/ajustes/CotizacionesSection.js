// components/ajustes/CotizacionesSection.js — N3-K1: IVA, vigencia, términos, datos de pago y textos por tipo de cotización.
// Reglas de siempre: los términos por tipo se SUMAN a los generales; los datos de pago por tipo los SUSTITUYEN.
'use client'
import { useState } from 'react'
import { QUOTE_TYPES, same } from '@/lib/settingsForm'
import DonnieIcon from '@/components/DonnieIcon'
import { Affects, SettingsField, fieldId } from './SettingsField'

export default function CotizacionesSection({ ctx }) {
  const [open, setOpen] = useState({})
  const applyDirty = 'apply_iva' in ctx.form && !same('apply_iva', ctx.base.apply_iva, ctx.form.apply_iva)
  return (
    <>
      <Affects>
        <p>Se aplica <strong>al publicar</strong>. Las cotizaciones ya publicadas y los recibos confirmados no cambian.</p>
        <ul>
          <li>Editar una cotización pendiente y guardarla aplica el IVA y los textos vigentes. Si por el IVA cambia el total, se avisa antes de publicar.</li>
          <li>«Renovar vigencia» desde Mis cotizaciones conserva el IVA y los textos.</li>
          <li>Las cotizaciones y recibos antiguos sin copia de la empresa ni PDF guardado muestran los términos y datos de pago generales vigentes.</li>
        </ul>
      </Affects>
      <section className="dn-card dn-cfg-card" aria-labelledby="cfg-h-iva">
        <h3 id="cfg-h-iva">Impuestos y vigencia</h3>
        <label className="dn-cfg-check" htmlFor={fieldId('apply_iva')}>
          <input id={fieldId('apply_iva')} type="checkbox" data-key="apply_iva" checked={!!ctx.form.apply_iva} onChange={(e) => ctx.set('apply_iva', e.target.checked)} />
          <span>Aplicar IVA</span>
          {applyDirty && <span className="dn-cfg-mark">Sin guardar</span>}
        </label>
        <div className="dn-cfg-row">
          <SettingsField name="iva_rate" ctx={ctx} inputMode="decimal" hint="De 0 a 100. Puede llevar decimales." />
          <SettingsField name="valid_days" ctx={ctx} inputMode="numeric" hint="Días con los que empieza una cotización nueva." />
        </div>
      </section>
      <section className="dn-card dn-cfg-card" aria-labelledby="cfg-h-textos">
        <h3 id="cfg-h-textos">Textos del documento</h3>
        <SettingsField name="terms" ctx={ctx} label="Términos y condiciones (cotización)" rows={6} />
        <SettingsField name="bank_info" ctx={ctx} rows={4} />
        <p className="dn-cfg-hint">
          Los datos de pago se incluyen en la cotización, no en el recibo. El recibo confirma la contratación; no acredita un pago.
          Los recibos anteriores mantienen su funcionamiento previo: al descargarlos pueden utilizar los datos de empresa y el logo vigentes en Ajustes.
        </p>
      </section>
      <section className="dn-card dn-cfg-card" aria-labelledby="cfg-h-tipos">
        <h3 id="cfg-h-tipos">Por tipo de cotización</h3>
        <p className="dn-cfg-hint">
          Opcional. Los <strong>términos específicos</strong> se agregan después de los generales (nunca los sustituyen). Los <strong>datos de pago específicos</strong>,
          cuando existen, reemplazan a los generales solo para ese tipo.
        </p>
        {QUOTE_TYPES.map((t) => {
          const keys = [`terms_by_type.${t.key}`, `bank_info_by_type.${t.key}`].filter((k) => k in ctx.form)
          if (!keys.length) return null
          const own = keys.some((k) => ctx.form[k].trim())
          const dirty = keys.some((k) => !same(k, ctx.base[k], ctx.form[k]))
          const isOpen = !!open[t.key]
          return (
            <div className="dn-cfg-fold" key={t.key}>
              <button type="button" className="dn-cfg-foldbtn" aria-expanded={isOpen} aria-controls={`cfg-fold-${t.key}`} data-testid={`type-${t.key}`} onClick={() => setOpen((o) => ({ ...o, [t.key]: !o[t.key] }))}>
                <span className="dn-cfg-foldname">{t.label}</span>
                {own && <span className="dn-h-chip dn-t-neutral">Con texto propio</span>}
                {dirty && <span className="dn-cfg-mark">Sin guardar</span>}
                <DonnieIcon name="down" />
              </button>
              {isOpen && (
                <div className="dn-cfg-foldbody" id={`cfg-fold-${t.key}`}>
                  <SettingsField name={`terms_by_type.${t.key}`} ctx={ctx} label="Términos específicos" placeholder="Opcional — se agrega después de los términos generales" />
                  <SettingsField name={`bank_info_by_type.${t.key}`} ctx={ctx} label="Datos de pago específicos" placeholder="Opcional — reemplaza los datos de pago generales para este tipo" />
                </div>
              )}
            </div>
          )
        })}
      </section>
    </>
  )
}
