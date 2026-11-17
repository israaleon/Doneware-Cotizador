// app/arco/page.js — módulo «Solicitudes ARCO»: bandeja de las solicitudes de derechos ARCO / revocación recibidas desde el sitio de DoneWare.
// Los datos viven en Supabase (tablas arco_*). Esta pantalla solo lee; los cambios se hacen en el detalle (/arco/[id]) con las funciones arco_*.
'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { listArcoRequests, listArcoUsers, getArcoSettings, setArcoDefaultAssignee } from '@/lib/arcoApi'
import {
  RIGHTS, STATUS_LABEL, STATUS_BADGE, CAPACITY_LABEL, filterRequests, summarize, dueState, formatDate, formatDateTime, shortUser, isOpen,
} from '@/lib/arcoRequests'

const REFRESH_MS = 60000

export default function ArcoPage() {
  const router = useRouter()
  const [rows, setRows] = useState([])
  const [users, setUsers] = useState([])
  const [me, setMe] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [defaultAssignee, setDefaultAssignee] = useState('')
  const [msg, setMsg] = useState(null)
  const [f, setF] = useState({ status: 'abiertas', right: '', assignee: 'todas', text: '' })
  const [quick, setQuick] = useState('') // '' | 'nuevas' | 'vencidas' | 'porvencer'

  const load = useCallback(async () => {
    const res = await listArcoRequests()
    if (!res.ok) setError(res.message); else { setError(''); setRows(res.rows) }
    setLoading(false)
  }, [])

  useEffect(() => {
    let alive = true
    // La carga vive dentro del efecto (el estado se actualiza después del await, no de forma síncrona).
    const refresh = async () => {
      const res = await listArcoRequests()
      if (!alive) return
      if (!res.ok) setError(res.message); else { setError(''); setRows(res.rows) }
      setLoading(false)
    }
    supabase.auth.getSession().then(({ data }) => { if (alive) setMe(data.session?.user?.id || null) })
    listArcoUsers().then((u) => { if (alive) setUsers(u) })
    getArcoSettings().then((s) => { if (alive) setDefaultAssignee(s?.default_assignee || '') })
    refresh()
    const t = setInterval(refresh, REFRESH_MS)
    window.addEventListener('focus', refresh)
    return () => { alive = false; clearInterval(t); window.removeEventListener('focus', refresh) }
  }, [])

  const emailOf = useMemo(() => Object.fromEntries(users.map((u) => [u.id, u.email])), [users])
  const summary = useMemo(() => summarize(rows), [rows])
  const list = useMemo(() => {
    let l = filterRequests(rows, f, me)
    if (quick === 'nuevas') l = l.filter((r) => r.status === 'nueva')
    if (quick === 'vencidas') l = l.filter((r) => dueState(r).kind === 'vencida')
    if (quick === 'porvencer') l = l.filter((r) => ['hoy', 'pronto'].includes(dueState(r).kind))
    return l
  }, [rows, f, me, quick])

  const pending = rows.filter((r) => isOpen(r.status) && r.status === 'nueva' && (!r.assigned_to || r.assigned_to === me)).length

  async function changeDefault(e) {
    const v = e.target.value
    setDefaultAssignee(v)
    const r = await setArcoDefaultAssignee(v || null)
    setMsg(r.ok ? { ok: true, text: 'Responsable por defecto actualizado. Aplica a las solicitudes que lleguen a partir de ahora.' } : { ok: false, text: r.message })
  }

  const chip = (key, n, t, warn) => (
    <button type="button" className={`arco-chip${warn && n ? ' warn' : ''}`} aria-pressed={quick === key} onClick={() => setQuick(quick === key ? '' : key)}>
      <span className="n">{n}</span><span className="t">{t}</span>
    </button>
  )

  return (
    <div>
      <h2 className="pagetitle">Solicitudes ARCO</h2>
      <div className="pagesub">Solicitudes de Acceso, Rectificación, Cancelación, Oposición y revocación del consentimiento recibidas desde el sitio web de DoneWare. La Ley da 20 días hábiles para responder desde la recepción.</div>

      {pending > 0 && (
        <div className="arco-banner" role="status">
          <b>{pending} solicitud{pending === 1 ? '' : 'es'} nueva{pending === 1 ? '' : 's'} por atender.</b>
          <span>Ábrela, pide la identificación al solicitante y registra cada paso.</span>
        </div>
      )}
      {msg && <div className={`arco-msg ${msg.ok ? 'ok' : 'err'}`} role="status">{msg.text}</div>}
      {error && <div className="arco-msg err" role="alert">{error} <button type="button" className="btn ghost small" onClick={load}>Reintentar</button></div>}

      <div className="arco-chips">
        {chip('', summary.abiertas, 'Abiertas', false)}
        {chip('nuevas', summary.nuevas, 'Nuevas', false)}
        {chip('porvencer', summary.porVencer, 'Por vencer (≤ 7 días)', false)}
        {chip('vencidas', summary.vencidas, 'Vencidas', true)}
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="fieldrow" style={{ marginBottom: 0 }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="arco-q">Buscar por folio, nombre o correo</label>
            <input id="arco-q" value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="arco-st">Estatus</label>
            <select id="arco-st" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
              <option value="abiertas">Abiertas</option>
              <option value="todas">Todas</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
        </div>
        <div className="fieldrow" style={{ marginTop: 12, marginBottom: 0 }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="arco-r">Derecho</label>
            <select id="arco-r" value={f.right} onChange={(e) => setF({ ...f, right: e.target.value })}>
              <option value="">Todos</option>
              {RIGHTS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="arco-a">Responsable</label>
            <select id="arco-a" value={f.assignee} onChange={(e) => setF({ ...f, assignee: e.target.value })}>
              <option value="todas">Todos</option>
              <option value="mias">Mis solicitudes</option>
              <option value="sin">Sin asignar</option>
              {users.map((u) => <option key={u.id} value={u.id}>{shortUser(u.email)}</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="panel">
        {loading ? (
          <div className="muted" style={{ padding: 20, textAlign: 'center' }}>Cargando…</div>
        ) : !list.length ? (
          <div className="muted" style={{ padding: 20, textAlign: 'center' }}>{rows.length ? 'No hay solicitudes que coincidan.' : 'Aún no se ha recibido ninguna solicitud ARCO.'}</div>
        ) : (
          <div className="table-scroll">
            <table className="datatable">
              <thead><tr><th>Folio</th><th>Recibida</th><th>Solicitante</th><th>Derechos</th><th>Estatus</th><th>Plazo</th><th>Responsable</th><th></th></tr></thead>
              <tbody>
                {list.map((r) => {
                  const d = dueState(r)
                  return (
                    <tr key={r.id} className={r.status === 'nueva' ? 'arco-row-new' : ''}>
                      <td><b>{r.folio}</b></td>
                      <td className="cell-ell" title={formatDateTime(r.received_at)}>{formatDate(r.received_at)}</td>
                      <td className="cell-ell" title={`${r.applicant_name} · ${r.applicant_email}`}>
                        {r.applicant_name}<div className="muted" style={{ fontSize: 11.5 }}>{CAPACITY_LABEL[r.capacity]}{r.capacity === 'representante' && r.data_subject_name ? ` de ${r.data_subject_name}` : ''}</div>
                      </td>
                      <td><div className="arco-rights">{(r.rights || []).map((x) => <span key={x} className="badge neutral">{x === 'Revocación del consentimiento' ? 'Revocación' : x}</span>)}</div></td>
                      <td><span className={`badge ${STATUS_BADGE[r.status]}`}>{(STATUS_LABEL[r.status] || r.status).toUpperCase()}</span>{r.extended && isOpen(r.status) ? <div className="muted" style={{ fontSize: 11 }}>Plazo ampliado</div> : null}</td>
                      <td><span className={`arco-due ${d.kind}`}>{d.label}</span>{isOpen(r.status) ? <div className="muted" style={{ fontSize: 11 }}>{formatDate(r.extended_due_on || r.respond_due_on)}</div> : null}</td>
                      <td className="cell-ell">{r.assigned_to ? shortUser(emailOf[r.assigned_to]) : <span className="muted">Sin asignar</span>}</td>
                      <td><button className="btn teal small" onClick={() => router.push(`/arco/${r.id}`)}>Abrir</button></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <h3>Responsable por defecto</h3>
        <div className="field" style={{ marginBottom: 6, maxWidth: 360 }}>
          <label htmlFor="arco-def">Las solicitudes nuevas se asignan a:</label>
          <select id="arco-def" value={defaultAssignee} onChange={changeDefault}>
            <option value="">Sin asignar (las ve todo el equipo)</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.email}</option>)}
          </select>
        </div>
        <div className="helptext">El distintivo del menú cuenta las solicitudes abiertas asignadas a ti o sin asignar. El aviso por correo llega a la dirección configurada en el Apps Script (ver ARCO-DONNIE-LEEME.md).</div>
      </div>
    </div>
  )
}
