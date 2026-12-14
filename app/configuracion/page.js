// app/configuracion/page.js
'use client'
import { RENEWAL_TEMPLATE_DEFAULTS } from '@/lib/templates'
import { useEffect, useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'

function GoogleConnectPanel() {
  const params = useSearchParams()
  const googleResult = params.get('google')
  const [status, setStatus] = useState(null)
  const [connecting, setConnecting] = useState(false)
  const [connectError, setConnectError] = useState('')

  async function loadStatus() {
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/google-oauth/status', { headers: { Authorization: `Bearer ${session?.access_token}` } })
    if (res.ok) setStatus(await res.json())
  }
  useEffect(() => { loadStatus() }, [googleResult])

  async function connect() {
    setConnecting(true)
    setConnectError('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setConnectError('No hay sesión activa — vuelve a iniciar sesión e intenta de nuevo.'); setConnecting(false); return }

      const res = await fetch('/api/google-oauth/init', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      const text = await res.text()
      let json = {}
      try { json = JSON.parse(text) } catch (e) { /* la respuesta no era JSON */ }

      if (!res.ok || !json.url) {
        setConnectError(`No se pudo iniciar la conexión (código ${res.status}): ${json.error || text.slice(0, 300) || 'sin más detalle'}`)
        setConnecting(false)
        return
      }
      window.location.assign(json.url)
    } catch (err) {
      setConnectError('No se pudo iniciar la conexión: ' + err.message)
      setConnecting(false)
    }
  }

  return (
    <div className="panel">
      <h3>Mi Google Calendar</h3>
      {googleResult === 'success' && <div className="helptext" style={{ color: 'var(--teal-dark)', marginBottom: 10 }}>✓ Cuenta conectada correctamente.</div>}
      {googleResult === 'error' && <div className="fielderr" style={{ marginBottom: 10 }}>No se pudo conectar tu cuenta. Intenta de nuevo.</div>}
      {connectError && <div className="fielderr" style={{ marginBottom: 10 }}>{connectError}</div>}
      <div className="helptext" style={{ marginBottom: 10 }}>
        Cada persona del equipo conecta su propio calendario — los servicios que agendes se crean en el tuyo, no en el de nadie más.
      </div>
      {status?.connected ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="badge rec">CONECTADO</span>
          <span className="muted">{status.googleEmail}</span>
          <button className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={connect} disabled={connecting}>
            {connecting ? 'Conectando…' : 'Volver a conectar'}
          </button>
        </div>
      ) : (
        <button className="btn teal small" onClick={connect} disabled={connecting}>
          {connecting ? 'Conectando…' : 'Conectar mi Google Calendar'}
        </button>
      )}
    </div>
  )
}

// Fase 6.3B — términos/pago específicos por tipo. Al guardar, un override
// vacío (o solo espacios) se ELIMINA de la clave en vez de guardarse como ''
// — así {} sigue significando limpiamente "sin overrides". Nunca toca
// ninguna clave que no sea una de estas tres (una clave futura desconocida
// sobrevive intacta).
const QUOTE_TYPES = [
  { key: 'instalacion', label: '🔧 Instalación' },
  { key: 'servicio', label: '🛠️ Servicio' },
  { key: 'venta', label: '📦 Venta de productos' },
]
function cleanByType(obj) {
  const next = { ...(obj || {}) }
  QUOTE_TYPES.forEach(({ key }) => {
    const v = (next[key] ?? '').toString().trim()
    if (v) next[key] = v
    else delete next[key]
  })
  return next
}

const RENEWAL_TEMPLATE_GROUPS = [
  { prefix: 'renewal_', title: 'Solo se renovó la vigencia' },
  { prefix: 'renewal_content_', title: 'Se actualizó el contenido y la vigencia' },
  { prefix: 'renewal_update_', title: 'Renovada antes: se actualizó el contenido sin ampliar la vigencia' },
]

export default function ConfiguracionPage() {
  const [config, setConfig] = useState(null)
  const [saving, setSaving] = useState(false)
  const [expandedTypes, setExpandedTypes] = useState({})

  useEffect(() => {
    supabase.from('app_config').select('*').eq('id', 1).single().then(({ data }) => setConfig(data))
  }, [])

  if (!config) return <div>Cargando…</div>

  function set(field, value) { setConfig((c) => ({ ...c, [field]: value })) }
  function setTypeField(kind, quoteType, value) {
    setConfig((c) => ({ ...c, [kind]: { ...(c[kind] || {}), [quoteType]: value } }))
  }
  function toggleType(key) { setExpandedTypes((e) => ({ ...e, [key]: !e[key] })) }
  async function handleLogoUpload(e) {
    const file = e.target.files[0]
    if (!file) return
    if (file.size > 1.5 * 1024 * 1024) { alert('La imagen pesa demasiado. Usa un archivo menor a 1.5 MB.'); return }
    const path = `logo-${Date.now()}.${file.name.split('.').pop()}`
    const { error } = await supabase.storage.from('logos').upload(path, file, { upsert: true })
    if (error) { alert('No se pudo subir el logo: ' + error.message); return }
    const { data } = supabase.storage.from('logos').getPublicUrl(path)
    await supabase.from('app_config').update({ logo_url: data.publicUrl }).eq('id', 1)
    set('logo_url', data.publicUrl)
  }

  async function save() {
    setSaving(true)
    const { id, next_quote_number, next_receipt_number, ...rest } = config
    const terms_by_type = cleanByType(rest.terms_by_type)
    const bank_info_by_type = cleanByType(rest.bank_info_by_type)
    const payload = { ...rest, terms_by_type, bank_info_by_type }
    const { error } = await supabase.from('app_config').update(payload).eq('id', 1)
    setSaving(false)
    if (error) { alert('No se pudo guardar: ' + error.message); return }
    setConfig((c) => ({ ...c, terms_by_type, bank_info_by_type }))
    alert('Configuración guardada.')
  }

  return (
    <div>
      <h2 className="pagetitle">Ajustes</h2>
      <div className="pagesub">Estos datos aparecen en tus cotizaciones, recibos y mensajes.</div>

      <Suspense fallback={null}><GoogleConnectPanel /></Suspense>

      <div className="panel">
        <h3>Datos de la empresa</h3>
        <div className="fieldrow">
          <div className="field"><label>Nombre de la empresa</label><input value={config.company_name || ''} onChange={(e) => set('company_name', e.target.value)} /></div>
          <div className="field"><label>Teléfono</label><input value={config.phone || ''} onChange={(e) => set('phone', e.target.value)} /></div>
        </div>
        <div className="fieldrow">
          <div className="field"><label>Correo</label><input value={config.email || ''} onChange={(e) => set('email', e.target.value)} /></div>
          <div className="field"><label>Dirección</label><input value={config.address || ''} onChange={(e) => set('address', e.target.value)} /></div>
        </div>
      </div>

      <div className="panel">
        <h3>Logotipo</h3>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ width: 64, height: 64, border: '1px solid var(--line)', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', background: '#FAFAFA' }}>
            {config.logo_url ? <img src={config.logo_url} alt="" style={{ maxWidth: '100%', maxHeight: '100%' }} /> : <span className="muted" style={{ fontSize: 10 }}>Sin logo</span>}
          </div>
          <div>
            <input type="file" accept="image/png,image/jpeg" onChange={handleLogoUpload} />
            <div className="helptext" style={{ marginTop: 6, marginBottom: 0 }}>PNG o JPG, menor a 1.5 MB. Se sube a Supabase Storage y se guarda al instante.</div>
          </div>
        </div>
      </div>

      <div className="panel">
        <h3>Impuestos y vigencia</h3>
        <div className="fieldrow">
          <div className="field">
            <label><input type="checkbox" checked={!!config.apply_iva} onChange={(e) => set('apply_iva', e.target.checked)} style={{ width: 'auto', marginRight: 6 }} />Aplicar IVA</label>
            <input type="number" min="0" step="0.1" value={config.iva_rate} onChange={(e) => set('iva_rate', parseFloat(e.target.value) || 0)} style={{ marginTop: 6 }} />
          </div>
          <div className="field"><label>Vigencia por defecto (días)</label><input type="number" min="1" value={config.valid_days} onChange={(e) => set('valid_days', parseInt(e.target.value) || 1)} /></div>
        </div>
      </div>

      <div className="panel">
        <h3>Textos del documento</h3>
        <div className="field"><label>Términos y condiciones (cotización)</label><textarea value={config.terms || ''} onChange={(e) => set('terms', e.target.value)} /></div>
        <div className="field">
          <label>Datos de pago</label>
          <textarea value={config.bank_info || ''} onChange={(e) => set('bank_info', e.target.value)} />
        </div>
        <div className="helptext" style={{ marginBottom: 0 }}>
          Los datos de pago se incluyen en la cotización, no en el recibo. El recibo confirma la contratación; no acredita un pago.
          Los recibos anteriores mantienen su funcionamiento previo: al descargarlos pueden utilizar los datos de empresa y el logo vigentes en Ajustes.
        </div>
      </div>

      <div className="panel">
        <h3>Términos y pago específicos por tipo</h3>
        <div className="helptext" style={{ marginTop: 0 }}>
          Opcionales, por tipo de cotización. Los <strong>términos específicos</strong> se agregan después de los generales de arriba (nunca los sustituyen). Los <strong>datos de pago específicos</strong>, cuando existen, reemplazan a los generales solo para ese tipo.
        </div>
        {QUOTE_TYPES.map((t) => (
          <div key={t.key} style={{ borderBottom: '1px solid #EEF0F1', paddingBottom: 10, marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 13 }}>{t.label}</strong>
              <button type="button" className="hist-toggle" aria-expanded={!!expandedTypes[t.key]} title="Ver términos y pago específicos" onClick={() => toggleType(t.key)}>
                {expandedTypes[t.key] ? '▲' : '▼'}
              </button>
            </div>
            {expandedTypes[t.key] && (
              <div style={{ marginTop: 10 }}>
                <div className="field">
                  <label>Términos específicos</label>
                  <textarea
                    value={(config.terms_by_type || {})[t.key] || ''}
                    onChange={(e) => setTypeField('terms_by_type', t.key, e.target.value)}
                    placeholder="Opcional — se agrega después de los términos generales"
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Datos de pago específicos</label>
                  <textarea
                    value={(config.bank_info_by_type || {})[t.key] || ''}
                    onChange={(e) => setTypeField('bank_info_by_type', t.key, e.target.value)}
                    placeholder="Opcional — reemplaza los datos de pago generales para este tipo"
                  />
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="panel">
        <h3>Plantillas para cotizaciones</h3>
        <div className="helptext">Variables: {'{cliente} {empresa} {folio} {tipo} {Tipo} {total} {vigencia} {telefono_empresa} {referencia} {link}'}</div>
        <div className="helptext">{'{link}'} es el enlace para revisar y aceptar la cotización en línea (solo cotizaciones publicadas y vigentes). Si una cotización no tiene enlace —por ejemplo, una antigua— se omite la línea completa donde escribas {'{link}'}; ponlo en una línea propia, como «Revísala y acéptala aquí: {'{link}'}».</div>
        <div className="field"><label>Asunto del correo</label><input value={config.email_subject_template || ''} onChange={(e) => set('email_subject_template', e.target.value)} /></div>
        <div className="field"><label>Cuerpo del correo</label><textarea style={{ minHeight: 130 }} value={config.email_body_template || ''} onChange={(e) => set('email_body_template', e.target.value)} /></div>
        <div className="field"><label>Mensaje de WhatsApp</label><textarea value={config.whatsapp_template || ''} onChange={(e) => set('whatsapp_template', e.target.value)} /></div>
      </div>

      <div className="panel" data-testid="renewal-templates">
        <h3>Plantillas para cotizaciones renovadas o actualizadas</h3>
        <div className="helptext">Se usan al enviar una versión renovada o actualizada que sigue abierta. No cambian las plantillas de primer envío. Una cotización vencida usa un aviso fijo que no invita a aceptarla. Variables: las de arriba y {'{fecha_vencimiento}'}.</div>
        {'renewal_email_subject_template' in config ? RENEWAL_TEMPLATE_GROUPS.map((g) => (
          <fieldset key={g.prefix} style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
            <legend style={{ fontWeight: 600 }}>{g.title}</legend>
            {[['email_subject_template', 'Asunto del correo'], ['email_body_template', 'Cuerpo del correo'], ['whatsapp_template', 'Mensaje de WhatsApp']].map(([k, label]) => (
              <div className="field" key={k}>
                <label htmlFor={g.prefix + k}>{label}</label>
                {k === 'email_subject_template'
                  ? <input id={g.prefix + k} value={config[g.prefix + k] || ''} placeholder={RENEWAL_TEMPLATE_DEFAULTS[g.prefix + k]} onChange={(e) => set(g.prefix + k, e.target.value)} />
                  : <textarea id={g.prefix + k} style={{ minHeight: 90 }} value={config[g.prefix + k] || ''} placeholder={RENEWAL_TEMPLATE_DEFAULTS[g.prefix + k]} onChange={(e) => set(g.prefix + k, e.target.value)} />}
              </div>
            ))}
          </fieldset>
        )) : (
          <div className="helptext" data-testid="renewal-templates-pending">Para editarlas falta aplicar la actualización de la base de datos. Mientras tanto se usan los textos base.</div>
        )}
      </div>

      <div className="panel">
        <h3>Plantillas para recibos</h3>
        <div className="helptext">Se usan al enviar un registro marcado como "recibo" — normalmente un tono de confirmación, no de propuesta.</div>
        <div className="field"><label>Asunto del correo</label><input value={config.receipt_email_subject_template || ''} onChange={(e) => set('receipt_email_subject_template', e.target.value)} /></div>
        <div className="field"><label>Cuerpo del correo</label><textarea style={{ minHeight: 130 }} value={config.receipt_email_body_template || ''} onChange={(e) => set('receipt_email_body_template', e.target.value)} /></div>
        <div className="field"><label>Mensaje de WhatsApp</label><textarea value={config.receipt_whatsapp_template || ''} onChange={(e) => set('receipt_whatsapp_template', e.target.value)} /></div>
      </div>

      <div className="savebar">
        <button className="btn teal" disabled={saving} onClick={save}>{saving ? 'Guardando…' : 'Guardar configuración'}</button>
      </div>
    </div>
  )
}
