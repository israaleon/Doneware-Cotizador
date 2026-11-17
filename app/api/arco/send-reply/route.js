// app/api/arco/send-reply/route.js — envía un correo al solicitante ARCO desde Donnie (vía Apps Script, con clave compartida).
// Toda la lógica está en lib/arcoReplyHandler.js (probada con dependencias falsas).
import { createClient } from '@supabase/supabase-js'
import { handleSendReply } from '@/lib/arcoReplyHandler'

export const dynamic = 'force-dynamic'
export const maxDuration = 40

// Cliente con la SESIÓN del usuario (para que auth.uid() quede como actor en la bitácora). Usa la clave pública, nunca service_role.
const userClient = (token) => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
  global: { headers: { Authorization: `Bearer ${token}` } },
})

export async function POST(request) {
  return handleSendReply(request, {
    userClient, env: process.env, fetchImpl: fetch,
    log: (tag, info) => console.error(`[${tag}]`, JSON.stringify(info)),
  })
}

const notAllowed = () => Response.json({ error: 'Método no permitido.' }, { status: 405, headers: { Allow: 'POST' } })
export const GET = notAllowed
export const PUT = notAllowed
export const PATCH = notAllowed
export const DELETE = notAllowed
