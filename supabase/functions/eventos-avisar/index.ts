// eventos-avisar — avisos da agenda do Lead+ por notificação do navegador (Web Push).
//
// Duas formas de chamar:
//   1. cron a cada minuto (pg_cron, chave anon): avisa os eventos cujo lembrete venceu.
//   2. botão "Testar notificação" da tela (JWT do usuário logado, body {teste:true}):
//      manda um aviso de teste só para os aparelhos de quem clicou.
//
// O par de chaves VAPID é gerado aqui na primeira execução e guardado em push_config,
// que só a service role lê. Ninguém precisa criar, copiar ou colar chave.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'
import webpush from 'npm:web-push@3.6.7'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})

const TIPOS: Record<string, string> = {
  reuniao: 'Reunião', ligacao: 'Ligação', email: 'E-mail', visita: 'Visita', outro: 'Compromisso',
}

async function chaves() {
  const { data } = await db.from('push_config').select('publica, privada').eq('id', 1).maybeSingle()
  if (data) return data
  const novo = webpush.generateVAPIDKeys()
  // on conflict: se duas execuções gerarem ao mesmo tempo, vale a primeira gravada
  await db.from('push_config').upsert({ id: 1, publica: novo.publicKey, privada: novo.privateKey },
    { onConflict: 'id', ignoreDuplicates: true })
  const { data: gravado } = await db.from('push_config').select('publica, privada').eq('id', 1).single()
  return gravado!
}

type Aviso = { title: string; body: string; tag: string; url: string }

// Manda para todos os aparelhos de um usuário. Inscrição morta (404/410) é apagada:
// é o navegador dizendo que aquela inscrição não existe mais.
async function enviar(userId: string, aviso: Aviso) {
  const { data: subs } = await db.from('push_inscricoes').select('id, endpoint, p256dh, auth').eq('user_id', userId)
  let ok = 0, falhas = 0
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(aviso),
        { TTL: 600, urgency: 'high' },
      )
      ok++
    } catch (e) {
      falhas++
      const status = (e as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) await db.from('push_inscricoes').delete().eq('id', s.id)
      else console.error('push falhou', status, (e as Error).message)
    }
  }
  return { aparelhos: subs?.length ?? 0, ok, falhas }
}

function quando(inicio: string, lembreteMin: number) {
  const hora = new Date(inicio).toLocaleTimeString('pt-BR', {
    hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo',
  })
  if (lembreteMin === 0) return `Agora · ${hora}`
  if (lembreteMin < 60) return `Em ${lembreteMin} min · ${hora}`
  if (lembreteMin < 1440) return `Em ${lembreteMin / 60}h · ${hora}`
  const dia = new Date(inicio).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' })
  return `${dia} às ${hora}`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  const { publica, privada } = await chaves()
  webpush.setVapidDetails('mailto:valora@valoratechsystem.com', publica, privada)

  const corpo = await req.json().catch(() => ({}))

  // ── Teste disparado pela tela: só para quem clicou ──
  if (corpo?.teste) {
    const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '')
    const { data: { user } } = await db.auth.getUser(token)
    if (!user) return json({ erro: 'precisa estar logado' }, 401)
    const r = await enviar(user.id, {
      title: 'Lead+ · notificação de teste',
      body: 'Se você está vendo isto, os avisos da agenda vão chegar neste aparelho.',
      tag: 'teste', url: '/calendario',
    })
    return json({ teste: true, ...r })
  }

  // ── Rotina do cron ──
  const { data: eventos, error } = await db.rpc('eventos_reivindicar_avisos')
  if (error) return json({ erro: error.message }, 500)

  const resultado = []
  for (const ev of eventos ?? []) {
    const r = await enviar(ev.criado_por, {
      title: `${TIPOS[ev.tipo] ?? 'Compromisso'}: ${ev.titulo}`,
      body: [quando(ev.inicio, ev.lembrete_min), ev.empresa, ev.local].filter(Boolean).join(' · '),
      tag: `evento-${ev.id}`,
      url: '/calendario',
    })
    resultado.push({ evento: ev.id, ...r })
  }
  return json({ avisados: resultado.length, resultado })
})
