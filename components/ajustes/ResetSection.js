// components/ajustes/ResetSection.js — N3-K1: botón «Reiniciar ajustes predeterminados» de una sección y su confirmación.
// El modal dice qué se borra y qué vuelve a su valor; no se cierra hasta que la operación termina o se cancela. Si falla, explica el motivo y deja
// reintentar; si otra sesión cambió algo de la sección, lo enseña antes de borrarlo.
'use client'
import { useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { RESET_LABEL, countLegacyDocuments } from '@/lib/settingsReset'
import DonnieModal from '@/components/DonnieModal'
import { readGoogleStatus } from './ConexionesSection'

const docs = (n) => (n === 1 ? '1 documento antiguo' : `${n} documentos antiguos`)
const shown = (x) => (x.key === 'logo_url' ? 'Otro logotipo' : typeof x.theirs === 'boolean' ? (x.theirs ? 'Sí' : 'No') : String(x.theirs).trim() === '' ? '(vacío)' : String(x.theirs))

function Body({ section, info }) {
  if (section === 'empresa') {
    return (
      <>
        <p>Se <strong>borrarán</strong> el nombre, el teléfono, el correo, la dirección y el logotipo de tu empresa. La sección quedará pendiente de configurar y habrá que completar los cuatro datos.</p>
        <p>Las cotizaciones y recibos con copia o PDF guardado no cambian.{info?.legacy > 0 && <> <strong data-testid="reset-legacy">Hay {docs(info.legacy)} sin copia propia:</strong> {info.legacy === 1 ? 'no podrá descargarse mientras falte el nombre de la empresa, y después saldrá' : 'no podrán descargarse mientras falte el nombre de la empresa, y después saldrán'} con los datos nuevos.</>}</p>
      </>
    )
  }
  if (section === 'cotizaciones') {
    return (
      <>
        <p>Se <strong>borrarán</strong> los términos y condiciones, los datos de pago y los textos propios de cada tipo de cotización.</p>
        <p>Se <strong>restablecerán</strong> el IVA (activado, 16 %) y la vigencia (15 días).</p>
        <p>Las cotizaciones y recibos con copia o PDF guardado no cambian.{info?.legacy > 0 && <> <strong data-testid="reset-legacy">Hay {docs(info.legacy)} sin copia propia:</strong> {info.legacy === 1 ? 'al descargarlo saldrá' : 'al descargarlos saldrán'} sin términos ni datos de pago.</>}</p>
      </>
    )
  }
  if (section === 'mensajes') {
    return (
      <>
        <p>Las 15 plantillas de correo y WhatsApp (cotización, renovación y recibo) se <strong>restablecerán</strong> a los textos predeterminados.</p>
        <p>Se borrará lo que hayas escrito en ellas.</p>
      </>
    )
  }
  if (!info) return <p role="status">Comprobando tu conexión…</p>
  if (info.state === 'error') return <p>No se pudo consultar tu conexión, así que no se puede reiniciar ahora.</p>
  if (info.state === 'none') return <p>No hay ninguna cuenta de Google conectada en Donnie: no hay nada que borrar. Se abrirá la guía de esta sección.</p>
  return (
    <>
      <p>Se <strong>desconectará tu cuenta de Google</strong>{info.googleEmail ? <> (<span className="dn-cfg-mail">{info.googleEmail}</span>)</> : null}: se borra la conexión guardada en Donnie.</p>
      <p>Tus eventos y servicios se conservan. Hasta que vuelvas a conectar podrás seguir guardando servicios en Donnie, pero no se crearán, cambiarán ni quitarán eventos en tu calendario.</p>
      <p>El permiso que diste en tu cuenta de Google <strong>no se retira</strong>: eso se hace desde Google. Las conexiones de otras personas no se tocan.</p>
    </>
  )
}

// run(section, { seen, google }) → { status:'ok', … } | { status:'conflict', conflicts } | { status:'error', message }
// hidden: no hay nada que reiniciar (ver isResetState); el componente sigue montado para que su modal cierre con normalidad.
export default function ResetSection({ section, label, unsaved, disabled, hidden, run, onDone }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflicts, setConflicts] = useState([])
  const [info, setInfo] = useState(null)
  const seen = useRef({})
  const turn = useRef(0)

  async function loadInfo() {
    const mine = ++turn.current
    setInfo(null)
    let next = null
    if (section === 'conexiones') next = await readGoogleStatus()
    else if (section !== 'mensajes') next = { legacy: await countLegacyDocuments(supabase) }
    if (mine === turn.current) setInfo(next)
  }
  function start() { seen.current = {}; setError(''); setConflicts([]); setOpen(true); loadInfo() }
  function cancel() { if (!busy) setOpen(false) }
  async function confirm() {
    if (busy) return
    setBusy(true); setError('')
    const result = await run(section, { seen: seen.current, google: info })
    setBusy(false)
    if (result.status === 'ok') { setOpen(false); onDone(section, result); return }
    if (result.status === 'conflict') {
      for (const x of result.conflicts) seen.current[x.key] = x.theirs
      setConflicts(result.conflicts)
      if (section === 'conexiones') loadInfo()
      return
    }
    setError(result.message)
  }

  const waiting = section === 'conexiones' && (!info || info.state === 'error')
  return (
    <div className="dn-cfg-reset">
      {!hidden && <button type="button" className="dn-h-btn" data-testid="reset-open" disabled={disabled} onClick={start}>{RESET_LABEL}</button>}
      <DonnieModal
        open={open} busy={busy} id="dn-cfg-reset" icon="alert" tone="warn" className="dn-cfg-modal" onCancel={cancel} title={`Reiniciar ${label}`}
        actions={<>
          <button type="button" className="dn-h-btn dn-h-primary" data-autofocus data-testid="reset-cancel" disabled={busy} onClick={cancel}>Cancelar</button>
          <button type="button" className="dn-h-btn" data-testid="reset-confirm" disabled={busy || waiting} onClick={confirm}>{busy ? 'Reiniciando…' : 'Confirmar reinicio'}</button>
        </>}
      >
        <div data-testid="reset-body">
          <Body section={section} info={info} />
          {unsaved > 0 && <p data-testid="reset-unsaved">También se descartará lo que tienes sin guardar en esta sección.</p>}
        </div>
        {conflicts.length > 0 && (
          <div role="alert" data-testid="reset-conflict">
            <p><strong>Otra sesión cambió esta sección.</strong> No se ha reiniciado nada. Si confirmas, también se borrará:</p>
            {conflicts.map((x) => (
              <div className="dn-cfg-diff" key={x.key} data-testid="reset-conflict-item" data-key={x.key}>
                <b>{x.label}</b>
                {x.key !== 'conexion' && <dl><dt>Guardado ahora</dt><dd>{shown(x)}</dd></dl>}
              </div>
            ))}
          </div>
        )}
        {error && <p className="dn-cfg-error" role="alert" data-testid="reset-error">{error}</p>}
      </DonnieModal>
    </div>
  )
}
