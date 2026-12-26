// components/ajustes/MensajesSection.js — N3-K1: plantillas de correo y WhatsApp (cotización, renovación y recibo).
'use client'
import { useState } from 'react'
import { RENEWAL_GROUPS, TEMPLATE_PARTS, renewalPlaceholder, same } from '@/lib/settingsForm'
import DonnieIcon from '@/components/DonnieIcon'
import { Affects, SettingsField } from './SettingsField'

const rowsFor = (part) => (part === 'body' ? 6 : 4)

export default function MensajesSection({ ctx }) {
  const [open, setOpen] = useState({})
  const hasRenewal = 'renewal_email_subject_template' in ctx.form
  return (
    <>
      <Affects>
        <p>Los mensajes se arman <strong>en el momento de enviar</strong>: un cambio aplica a todos los envíos desde ahora, también de documentos anteriores. Los PDF no cambian.</p>
        <ul>
          <li>Una cotización vencida usa un aviso fijo que no invita a aceptarla.</li>
          <li>Los documentos históricos en inglés conservan las plantillas que se congelaron al publicarlos.</li>
        </ul>
      </Affects>
      <section className="dn-card dn-cfg-card" aria-labelledby="cfg-h-vars">
        <h3 id="cfg-h-vars">Variables</h3>
        <p className="dn-cfg-vars">{'{cliente} {empresa} {folio} {tipo} {Tipo} {total} {vigencia} {telefono_empresa} {referencia} {link}'}</p>
        <p className="dn-cfg-hint">{'{link}'} es el enlace para revisar y aceptar la cotización en línea (solo cotizaciones publicadas y vigentes). Si una cotización no tiene enlace —por ejemplo, una antigua— se omite la oración donde escribas {'{link}'}; ponlo en una línea propia, como «Revísala y acéptala aquí: {'{link}'}».</p>
      </section>
      <section className="dn-card dn-cfg-card" aria-labelledby="cfg-h-mcot">
        <h3 id="cfg-h-mcot">Cotizaciones</h3>
        {TEMPLATE_PARTS.map((p) => <SettingsField key={p.suffix} name={p.suffix} ctx={ctx} label={p.label} rows={rowsFor(p.part)} />)}
      </section>
      <section className="dn-card dn-cfg-card" aria-labelledby="cfg-h-mren" data-testid="renewal-templates">
        <h3 id="cfg-h-mren">Cotizaciones renovadas o actualizadas</h3>
        <p className="dn-cfg-hint">Se usan al enviar una versión renovada o actualizada que sigue abierta. No cambian las plantillas de primer envío. Variables: las de arriba y {'{fecha_vencimiento}'}. Si dejas una vacía se usa el texto base.</p>
        {hasRenewal ? RENEWAL_GROUPS.map((g) => {
          const keys = TEMPLATE_PARTS.map((p) => g.prefix + p.suffix)
          const dirty = keys.some((k) => !same(k, ctx.base[k], ctx.form[k]))
          const isOpen = !!open[g.prefix]
          return (
            <div className="dn-cfg-fold" key={g.prefix}>
              <button type="button" className="dn-cfg-foldbtn" aria-expanded={isOpen} aria-controls={`cfg-fold-${g.prefix}`} data-testid={`group-${g.prefix}`} onClick={() => setOpen((o) => ({ ...o, [g.prefix]: !o[g.prefix] }))}>
                <span className="dn-cfg-foldname">{g.title}</span>
                {dirty && <span className="dn-cfg-mark">Sin guardar</span>}
                <DonnieIcon name="down" />
              </button>
              {isOpen && (
                <div className="dn-cfg-foldbody" id={`cfg-fold-${g.prefix}`}>
                  {TEMPLATE_PARTS.map((p) => <SettingsField key={p.suffix} name={g.prefix + p.suffix} ctx={ctx} label={p.label} rows={rowsFor(p.part)} placeholder={renewalPlaceholder(g.prefix + p.suffix)} />)}
                </div>
              )}
            </div>
          )
        }) : <p className="dn-cfg-hint" data-testid="renewal-templates-pending">Para editarlas falta aplicar la actualización de la base de datos. Mientras tanto se usan los textos base.</p>}
      </section>
      <section className="dn-card dn-cfg-card" aria-labelledby="cfg-h-mrec">
        <h3 id="cfg-h-mrec">Recibos</h3>
        <p className="dn-cfg-hint">Se usan al enviar un registro marcado como «recibo»: normalmente un tono de confirmación, no de propuesta.</p>
        {TEMPLATE_PARTS.map((p) => <SettingsField key={p.suffix} name={'receipt_' + p.suffix} ctx={ctx} label={p.label} rows={rowsFor(p.part)} />)}
      </section>
    </>
  )
}
