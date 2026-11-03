// Agenda do Lead+ — eventos marcados e avisos por notificação do navegador.
//
// Cada pessoa vê só os próprios eventos: quem garante é a RLS de `eventos`
// (criado_por = auth.uid()), não um filtro aqui. O aviso na hora é disparado
// pela Edge Function `eventos-avisar`, que roda a cada minuto pelo pg_cron.
import { supabase, TENANT_ID } from '@/lib/supabase'

export type TipoEvento = 'reuniao' | 'ligacao' | 'email' | 'visita' | 'outro'

export interface Evento {
  id: string
  titulo: string
  tipo: TipoEvento
  inicio: string
  fim: string | null
  lead_id: string | null
  descricao: string | null
  local: string | null
  lembrete_min: number
  leads?: { empresa: string | null } | null
}

export type EventoNovo = Omit<Evento, 'id' | 'leads'>

export const LEMBRETES: { valor: number; rotulo: string }[] = [
  { valor: 0,    rotulo: 'Na hora' },
  { valor: 5,    rotulo: '5 min antes' },
  { valor: 15,   rotulo: '15 min antes' },
  { valor: 30,   rotulo: '30 min antes' },
  { valor: 60,   rotulo: '1 hora antes' },
  { valor: 1440, rotulo: '1 dia antes' },
]

// Mês inteiro no fuso do navegador, mais a semana que encosta nas bordas:
// a grade mostra dias do mês vizinho e eles não podem aparecer vazios por engano.
export async function fetchEventos(ano: number, mes: number): Promise<Evento[]> {
  const inicio = new Date(ano, mes, 1 - 7).toISOString()
  const fim    = new Date(ano, mes + 1, 1 + 7).toISOString()
  const { data, error } = await supabase
    .from('eventos')
    .select('id, titulo, tipo, inicio, fim, lead_id, descricao, local, lembrete_min, leads(empresa)')
    .gte('inicio', inicio)
    .lt('inicio', fim)
    .order('inicio', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as Evento[]
}

export async function salvarEvento(ev: EventoNovo, id?: string): Promise<void> {
  const linha = { ...ev, tenant_id: TENANT_ID }
  const { error } = id
    ? await supabase.from('eventos').update(linha).eq('id', id)
    : await supabase.from('eventos').insert(linha)
  if (error) throw new Error(error.message)
}

export async function excluirEvento(id: string): Promise<void> {
  const { error } = await supabase.from('eventos').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

export async function buscarLeads(termo: string): Promise<{ id: string; empresa: string }[]> {
  if (termo.trim().length < 2) return []
  const { data } = await supabase
    .from('leads')
    .select('id, empresa')
    .eq('tenant_id', TENANT_ID)
    .ilike('empresa', `%${termo.trim()}%`)
    .order('empresa')
    .limit(8)
  return (data ?? []) as { id: string; empresa: string }[]
}

// ── Notificações do navegador ────────────────────────────────

export type EstadoAvisos = 'sem-suporte' | 'bloqueado' | 'desligado' | 'ligado'

export function suportaAvisos(): boolean {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

export async function estadoAvisos(): Promise<EstadoAvisos> {
  if (!suportaAvisos()) return 'sem-suporte'
  if (Notification.permission === 'denied') return 'bloqueado'
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = await reg?.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'ligado' : 'desligado'
}

function base64ParaBytes(b64: string): Uint8Array {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const bruto = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bruto, c => c.charCodeAt(0))
}

// Pede permissão, registra o service worker e grava a inscrição deste aparelho.
// Cada navegador/aparelho é uma inscrição: quem usa computador e celular ativa nos dois.
export async function ativarAvisos(): Promise<EstadoAvisos> {
  if (!suportaAvisos()) return 'sem-suporte'
  const permissao = await Notification.requestPermission()
  if (permissao !== 'granted') return permissao === 'denied' ? 'bloqueado' : 'desligado'

  const { data: chave, error } = await supabase.rpc('push_chave_publica')
  if (error || !chave) throw new Error('Chave de notificação indisponível. Tente de novo em 1 minuto.')

  const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64ParaBytes(chave as string),
    })

  const j = sub.toJSON()
  const { error: e2 } = await supabase.from('push_inscricoes').upsert({
    endpoint: sub.endpoint,
    p256dh: j.keys?.p256dh,
    auth: j.keys?.auth,
    user_agent: navigator.userAgent.slice(0, 200),
  }, { onConflict: 'endpoint' })
  if (e2) throw new Error(e2.message)
  return 'ligado'
}

export async function testarAvisos(): Promise<{ aparelhos: number; ok: number }> {
  const { data, error } = await supabase.functions.invoke('eventos-avisar', { body: { teste: true } })
  if (error) throw new Error(error.message)
  return data
}
