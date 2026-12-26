// components/ajustes/LogoCard.js — N3-K1: logo de la empresa. Se guarda al momento, pero solo después de comprobar que el archivo se puede usar en el PDF
// (lib/logoRules.js + la misma prueba de incrustación que hace la publicación) y que la dirección pública entrega esos mismos bytes. Si otra sesión
// cambió el logo, se pregunta antes de reemplazarlo. La prueba del logo ya guardado solo lee.
'use client'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { fetchCurrentLogo } from '@/lib/quoteLogo'
import { inspectLogoBytes, LOGO_ACCEPT, LOGO_ERRORS, LOGO_HINT, LOGO_MAX_BYTES } from '@/lib/logoRules'
import { saveLogo } from '@/lib/settingsSave'
import DonnieModal from '@/components/DonnieModal'

const toDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(r.result)
  r.onerror = () => reject(r.error)
  r.readAsDataURL(blob)
})

// ¿Se puede dibujar en el PDF? Primero las reglas sobre los bytes, luego el navegador la decodifica y por último jsPDF la incrusta de verdad.
async function checkImage(blob) {
  if (blob.size > LOGO_MAX_BYTES) return { ok: false, message: LOGO_ERRORS.size }
  const inspected = inspectLogoBytes(new Uint8Array(await blob.arrayBuffer()))
  if (!inspected.ok) return inspected
  const typed = new Blob([blob], { type: inspected.type })
  try {
    const bitmap = await createImageBitmap(typed)
    bitmap.close?.()
  } catch {
    return { ok: false, message: LOGO_ERRORS.damaged }
  }
  try {
    const { assertLogoEmbeddable } = await import('@/lib/pdf')
    assertLogoEmbeddable(await toDataUrl(typed))
  } catch {
    return { ok: false, message: LOGO_ERRORS.embed }
  }
  return { ...inspected, blob: typed }
}

async function checkSaved(url) {
  const fetched = await fetchCurrentLogo(url)
  if (!fetched.ok) return { state: 'blocked', message: 'No se pudo descargar el logotipo guardado (o no es PNG ni JPG). Mientras siga así no se podrán publicar cotizaciones.' }
  const check = await checkImage(fetched.blob)
  if (check.ok) return { state: 'ok', message: 'Comprobado: se puede usar en el PDF.' }
  if (check.code === 'size' || check.code === 'side') return { state: 'ok', message: `Se puede usar en el PDF, aunque es más grande de lo recomendado (${LOGO_HINT})` }
  return { state: 'bad', message: `El logotipo guardado puede fallar en el PDF. ${check.message}` }
}

export default function LogoCard({ url, onSaved }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState('') // '' | 'check' | 'upload'
  const [result, setResult] = useState(null) // { tone: 'ok' | 'error', text }
  const [saved, setSaved] = useState({ url: null }) // comprobación del logo guardado
  const [broken, setBroken] = useState('') // url que no se pudo mostrar
  const [conflict, setConflict] = useState(null) // { row, theirs, file }

  useEffect(() => {
    if (!url) return undefined
    let active = true
    checkSaved(url).then((r) => { if (active) setSaved({ url, ...r }) }).catch(() => { if (active) setSaved({ url, state: 'blocked', message: 'No se pudo comprobar el logotipo guardado.' }) })
    return () => { active = false }
  }, [url])
  const status = url && saved.url === url ? saved : null

  async function send(file, expected) {
    setBusy('check'); setResult(null)
    const check = await checkImage(file)
    if (!check.ok) { setBusy(''); setResult({ tone: 'error', text: `${check.message} El logotipo actual sigue igual.` }); return }
    setBusy('upload')
    const out = await saveLogo({
      db: supabase, expected, path: `logo-${Date.now()}.${check.ext}`,
      upload: async (path) => {
        const { error } = await supabase.storage.from('logos').upload(path, check.blob, { upsert: true, contentType: check.type })
        if (error) throw new Error(error.message)
        return supabase.storage.from('logos').getPublicUrl(path).data.publicUrl
      },
      verify: async (publicUrl) => {
        const fetched = await fetchCurrentLogo(publicUrl)
        return fetched.ok && fetched.contentType === check.type && fetched.blob.size === check.blob.size
      },
    })
    setBusy('')
    if (out.status === 'ok') { onSaved(out.row); setResult({ tone: 'ok', text: 'Logotipo guardado. Se usará en lo que publiques desde ahora.' }); return }
    if (out.status === 'conflict') { setConflict({ row: out.row, theirs: out.theirs, file }); return }
    setResult({ tone: 'error', text: out.message })
  }

  function keep() {
    const c = conflict
    if (!c) return
    onSaved(c.row); setConflict(null)
    setResult({ tone: 'error', text: 'Tu archivo no se guardó: se conservó el logotipo de la otra sesión.' })
  }
  function replace() {
    const c = conflict
    if (!c) return
    setConflict(null); onSaved(c.row); send(c.file, c.theirs)
  }

  function pick(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // permite volver a elegir el mismo archivo
    if (file) send(file, url || '')
  }

  return (
    <section className="dn-card dn-cfg-card" aria-labelledby="cfg-h-logo">
      <h3 id="cfg-h-logo">Logotipo de empresa</h3>
      <p className="dn-cfg-hint">Agrega el logotipo de tu empresa</p>
      <div className="dn-cfg-logo">
        <div className="dn-cfg-logo-box">
          {!url ? <span>Sin logotipo</span>
            : broken === url ? <span>No se pudo cargar</span>
              : <img src={url} alt="Logotipo actual de la empresa" data-testid="logo-img" onError={() => setBroken(url)} />}
        </div>
        <div className="dn-cfg-logo-side">
          <input ref={inputRef} type="file" accept={LOGO_ACCEPT} className="dn-sr" tabIndex={-1} aria-hidden="true" data-testid="logo-input" onChange={pick} />
          <button type="button" className="dn-h-btn" disabled={!!busy} onClick={() => inputRef.current?.click()}>
            {busy === 'check' ? 'Comprobando…' : busy === 'upload' ? 'Guardando…' : url ? 'Cambiar logotipo' : 'Subir logotipo'}
          </button>
          <p className="dn-cfg-hint">{LOGO_HINT} Se guarda al momento, sin usar «Guardar cambios».</p>
          {url && !status && !busy && <p className="dn-cfg-hint" role="status">Comprobando el logotipo guardado…</p>}
          {status && <p className={status.state === 'ok' ? 'dn-cfg-okline' : 'dn-cfg-error'} role={status.state === 'ok' ? undefined : 'alert'} data-testid="logo-status">{status.message}</p>}
          {result && <p className={result.tone === 'ok' ? 'dn-cfg-okline' : 'dn-cfg-error'} role={result.tone === 'ok' ? 'status' : 'alert'} data-testid="logo-result">{result.text}</p>}
        </div>
      </div>
      <DonnieModal
        open={!!conflict} id="dn-cfg-logo" icon="alert" tone="warn" onCancel={keep} title="Otra sesión cambió el logotipo"
        actions={<>
          <button type="button" className="dn-h-btn dn-h-primary" data-autofocus data-testid="logo-keep" onClick={keep}>Conservar el guardado</button>
          <button type="button" className="dn-h-btn" data-testid="logo-replace" onClick={replace}>Reemplazar con mi archivo</button>
        </>}
      >
        <p>Mientras tenías esta pantalla abierta se guardó otro logotipo. Tu archivo no se ha subido como logotipo.</p>
        {conflict?.theirs ? <p><img className="dn-cfg-logo-mini" src={conflict.theirs} alt="Logotipo guardado por la otra sesión" /></p> : <p>Ahora no hay logotipo guardado.</p>}
      </DonnieModal>
    </section>
  )
}
