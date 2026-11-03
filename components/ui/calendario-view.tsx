'use client'
// Calendário do Lead+ — agenda pessoal com aviso por notificação do navegador.
// Antes desta versão a tela lia uma tabela `activities` que não existe (o erro era
// engolido e o mês aparecia sempre vazio) e não tinha como marcar nada.
import { useState, useEffect, useMemo, useCallback } from 'react'
import {
  ChevronLeft, ChevronRight, X, Phone, Mail, Users, MapPin, CalendarClock,
  Loader2, Plus, Bell, BellOff, BellRing, Trash2, Search,
} from 'lucide-react'
import {
  fetchEventos, salvarEvento, excluirEvento, buscarLeads, LEMBRETES,
  estadoAvisos, ativarAvisos, testarAvisos,
  type Evento, type TipoEvento, type EstadoAvisos,
} from '@/lib/agenda'

const TIPOS: Record<TipoEvento, { label: string; color: string; bg: string; icon: any }> = {
  reuniao: { label: 'Reunião', color: '#d97706', bg: 'rgba(251,191,36,0.18)',  icon: Users },
  ligacao: { label: 'Ligação', color: '#2563eb', bg: 'rgba(96,165,250,0.18)',  icon: Phone },
  email:   { label: 'E-mail',  color: '#059669', bg: 'rgba(52,211,153,0.18)',  icon: Mail },
  visita:  { label: 'Visita',  color: '#db2777', bg: 'rgba(244,114,182,0.18)', icon: MapPin },
  outro:   { label: 'Outro',   color: '#7c3aed', bg: 'rgba(167,139,250,0.18)', icon: CalendarClock },
}

const WEEKDAYS = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb']
const MONTHS   = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']

const p2 = (n: number) => String(n).padStart(2, '0')
const chaveDia = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

// ── Formulário ────────────────────────────────────────────────

interface Form {
  titulo: string; tipo: TipoEvento; dia: string; inicio: string; fim: string
  lembrete_min: number; local: string; descricao: string
  lead_id: string | null; lead_nome: string
}

function formVazio(dia: string): Form {
  const agora = new Date()
  // próxima meia hora cheia, para o caso comum de marcar algo para hoje
  const m = agora.getMinutes() < 30 ? 30 : 60
  const ini = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate(), agora.getHours(), m)
  const fim = new Date(ini.getTime() + 60 * 60000)
  return {
    titulo: '', tipo: 'reuniao', dia,
    inicio: `${p2(ini.getHours())}:${p2(ini.getMinutes())}`,
    fim: `${p2(fim.getHours())}:${p2(fim.getMinutes())}`,
    lembrete_min: 15, local: '', descricao: '', lead_id: null, lead_nome: '',
  }
}

function formDe(ev: Evento): Form {
  const i = new Date(ev.inicio)
  const f = ev.fim ? new Date(ev.fim) : null
  return {
    titulo: ev.titulo, tipo: ev.tipo, dia: chaveDia(i),
    inicio: `${p2(i.getHours())}:${p2(i.getMinutes())}`,
    fim: f ? `${p2(f.getHours())}:${p2(f.getMinutes())}` : '',
    lembrete_min: ev.lembrete_min, local: ev.local ?? '', descricao: ev.descricao ?? '',
    lead_id: ev.lead_id, lead_nome: ev.leads?.empresa ?? '',
  }
}

function ModalEvento({ evento, diaInicial, onFechar, onSalvo }: {
  evento: Evento | null; diaInicial: string; onFechar: () => void; onSalvo: () => void
}) {
  const [f, setF] = useState<Form>(() => evento ? formDe(evento) : formVazio(diaInicial))
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [busca, setBusca] = useState('')
  const [sugestoes, setSugestoes] = useState<{ id: string; empresa: string }[]>([])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(s => ({ ...s, [k]: v }))

  useEffect(() => {
    const t = setTimeout(() => { buscarLeads(busca).then(setSugestoes) }, 250)
    return () => clearTimeout(t)
  }, [busca])

  async function salvar() {
    setErro('')
    if (!f.titulo.trim()) return setErro('Dê um título ao evento.')
    const inicio = new Date(`${f.dia}T${f.inicio}`)
    const fim = f.fim ? new Date(`${f.dia}T${f.fim}`) : null
    if (isNaN(inicio.getTime())) return setErro('Data ou hora inválida.')
    if (fim && fim < inicio) return setErro('O fim não pode ser antes do início.')
    setSalvando(true)
    try {
      await salvarEvento({
        titulo: f.titulo.trim(), tipo: f.tipo,
        inicio: inicio.toISOString(), fim: fim ? fim.toISOString() : null,
        lembrete_min: f.lembrete_min, local: f.local.trim() || null,
        descricao: f.descricao.trim() || null, lead_id: f.lead_id,
      }, evento?.id)
      onSalvo()
    } catch (e) {
      setErro(`Não foi possível salvar: ${(e as Error).message}`)
      setSalvando(false)
    }
  }

  async function excluir() {
    if (!evento) return
    setSalvando(true)
    try { await excluirEvento(evento.id); onSalvo() }
    catch (e) { setErro(`Não foi possível excluir: ${(e as Error).message}`); setSalvando(false) }
  }

  const campo = 'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-[13px] text-gray-800 outline-none focus:border-indigo-400'
  const rotulo = 'mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onFechar}>
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-bold text-gray-800">{evento ? 'Editar evento' : 'Novo evento'}</h2>
          <button onClick={onFechar} className="text-gray-400 hover:text-gray-700"><X size={16} /></button>
        </div>

        <div className="flex flex-col gap-3">
          <div>
            <label className={rotulo}>Título</label>
            <input autoFocus className={campo} value={f.titulo} placeholder="Ex.: Reunião de proposta"
              onChange={e => set('titulo', e.target.value)} />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(TIPOS) as TipoEvento[]).map(t => {
              const c = TIPOS[t]; const ativo = f.tipo === t
              return (
                <button key={t} type="button" onClick={() => set('tipo', t)}
                  className="rounded-full px-3 py-1 text-[12px] font-medium transition-all"
                  style={{ background: ativo ? c.color : c.bg, color: ativo ? '#fff' : c.color }}>
                  {c.label}
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-3 sm:col-span-1">
              <label className={rotulo}>Dia</label>
              <input type="date" className={campo} value={f.dia} onChange={e => set('dia', e.target.value)} />
            </div>
            <div>
              <label className={rotulo}>Início</label>
              <input type="time" className={campo} value={f.inicio} onChange={e => set('inicio', e.target.value)} />
            </div>
            <div>
              <label className={rotulo}>Fim</label>
              <input type="time" className={campo} value={f.fim} onChange={e => set('fim', e.target.value)} />
            </div>
          </div>

          <div>
            <label className={rotulo}>Avisar</label>
            <select className={campo} value={f.lembrete_min} onChange={e => set('lembrete_min', Number(e.target.value))}>
              {LEMBRETES.map(l => <option key={l.valor} value={l.valor}>{l.rotulo}</option>)}
            </select>
          </div>

          <div className="relative">
            <label className={rotulo}>Lead (opcional)</label>
            {f.lead_id ? (
              <div className="flex items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-[13px] text-indigo-800">
                {f.lead_nome}
                <button onClick={() => setF(s => ({ ...s, lead_id: null, lead_nome: '' }))}><X size={13} /></button>
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input className={`${campo} pl-8`} value={busca} placeholder="Buscar empresa…"
                    onChange={e => setBusca(e.target.value)} />
                </div>
                {sugestoes.length > 0 && (
                  <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg">
                    {sugestoes.map(s => (
                      <button key={s.id} className="block w-full px-3 py-2 text-left text-[13px] text-gray-700 hover:bg-gray-50"
                        onClick={() => { setF(x => ({ ...x, lead_id: s.id, lead_nome: s.empresa })); setBusca(''); setSugestoes([]) }}>
                        {s.empresa}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          <div>
            <label className={rotulo}>Local ou link</label>
            <input className={campo} value={f.local} placeholder="Endereço, Meet, Teams…"
              onChange={e => set('local', e.target.value)} />
          </div>

          <div>
            <label className={rotulo}>Observações</label>
            <textarea className={campo} rows={2} value={f.descricao} onChange={e => set('descricao', e.target.value)} />
          </div>

          {erro && <p className="rounded-lg bg-red-50 px-3 py-2 text-[12px] text-red-600">{erro}</p>}

          <div className="mt-1 flex items-center gap-2">
            {evento && (
              <button onClick={excluir} disabled={salvando}
                className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-medium text-red-600 hover:bg-red-50">
                <Trash2 size={13} />Excluir
              </button>
            )}
            <button onClick={onFechar} className="ml-auto rounded-lg px-4 py-2 text-[13px] text-gray-500 hover:bg-gray-100">
              Cancelar
            </button>
            <button onClick={salvar} disabled={salvando}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
              {salvando && <Loader2 size={13} className="animate-spin" />}Salvar
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Botão de notificações ─────────────────────────────────────

function BotaoAvisos() {
  const [estado, setEstado] = useState<EstadoAvisos | null>(null)
  const [msg, setMsg] = useState('')
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => { estadoAvisos().then(setEstado) }, [])

  async function ativar() {
    setOcupado(true); setMsg('')
    try { setEstado(await ativarAvisos()) }
    catch (e) { setMsg((e as Error).message) }
    setOcupado(false)
  }
  async function testar() {
    setOcupado(true); setMsg('')
    try {
      const r = await testarAvisos()
      setMsg(r.ok > 0 ? 'Aviso de teste enviado — deve aparecer em segundos.' : 'Nenhum aparelho recebeu. Ative de novo.')
    } catch (e) { setMsg((e as Error).message) }
    setOcupado(false)
  }

  if (!estado) return null
  const pilula = 'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-all'
  return (
    <div className="flex items-center gap-2">
      {estado === 'ligado' && (
        <>
          <span className={`${pilula} bg-emerald-500/20 text-emerald-200`}><BellRing size={13} />Avisos ligados</span>
          <button onClick={testar} disabled={ocupado} className={`${pilula} bg-white/10 text-white hover:bg-white/20`}>Testar</button>
        </>
      )}
      {estado === 'desligado' && (
        <button onClick={ativar} disabled={ocupado} className={`${pilula} bg-amber-400 text-gray-900 hover:bg-amber-300`}>
          {ocupado ? <Loader2 size={13} className="animate-spin" /> : <Bell size={13} />}Ativar avisos neste aparelho
        </button>
      )}
      {estado === 'bloqueado' && (
        <span className={`${pilula} bg-red-500/20 text-red-200`} title="Libere em: cadeado ao lado do endereço → Notificações → Permitir">
          <BellOff size={13} />Notificações bloqueadas no navegador
        </span>
      )}
      {estado === 'sem-suporte' && (
        <span className={`${pilula} bg-white/10 text-white/70`} title="No iPhone: Compartilhar → Adicionar à Tela de Início, e abra o Lead+ por lá">
          <BellOff size={13} />Este navegador não recebe avisos
        </span>
      )}
      {msg && <span className="text-[11px] text-white/80">{msg}</span>}
    </div>
  )
}

// ── Calendário ────────────────────────────────────────────────

export function CalendarioView() {
  const hoje = new Date()
  const [ano, setAno] = useState(hoje.getFullYear())
  const [mes, setMes] = useState(hoje.getMonth())
  const [eventos, setEventos] = useState<Evento[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [selecionado, setSelecionado] = useState<string | null>(null)
  const [modal, setModal] = useState<{ evento: Evento | null; dia: string } | null>(null)

  const carregar = useCallback(() => {
    setCarregando(true); setErro('')
    fetchEventos(ano, mes)
      .then(setEventos)
      .catch(e => setErro(`Não foi possível carregar a agenda: ${e.message}`))
      .finally(() => setCarregando(false))
  }, [ano, mes])

  useEffect(() => { carregar() }, [carregar])

  function mudarMes(delta: number) {
    const d = new Date(ano, mes + delta, 1)
    setAno(d.getFullYear()); setMes(d.getMonth()); setSelecionado(null)
  }

  const semanas = useMemo(() => {
    const primeiro = new Date(ano, mes, 1).getDay()
    const total = new Date(ano, mes + 1, 0).getDate()
    const cel: (number | null)[] = Array(primeiro).fill(null)
    for (let d = 1; d <= total; d++) cel.push(d)
    while (cel.length % 7) cel.push(null)
    const s = []
    for (let i = 0; i < cel.length; i += 7) s.push(cel.slice(i, i + 7))
    return s
  }, [ano, mes])

  const porDia = useMemo(() => {
    const m: Record<string, Evento[]> = {}
    eventos.forEach(e => { const k = chaveDia(new Date(e.inicio)); (m[k] ??= []).push(e) })
    return m
  }, [eventos])

  const chave = (d: number | null) => d ? `${ano}-${p2(mes + 1)}-${p2(d)}` : ''
  const chaveHoje = chaveDia(hoje)
  const doDia = selecionado ? (porDia[selecionado] ?? []) : []
  const doMes = eventos.filter(e => { const d = new Date(e.inicio); return d.getMonth() === mes && d.getFullYear() === ano })

  const salvo = () => { setModal(null); carregar() }

  return (
    <div className="flex h-full overflow-hidden">
      <div className="flex flex-1 flex-col overflow-auto p-4">

        {/* Cabeçalho — sobre o fundo escuro do app, por isso texto claro */}
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <button onClick={() => mudarMes(-1)} aria-label="Mês anterior"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 text-white/70 hover:bg-white/10 hover:text-white">
              <ChevronLeft size={14} />
            </button>
            <span className="w-40 text-center text-[15px] font-bold text-white drop-shadow">{MONTHS[mes]} {ano}</span>
            <button onClick={() => mudarMes(1)} aria-label="Próximo mês"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 text-white/70 hover:bg-white/10 hover:text-white">
              <ChevronRight size={14} />
            </button>
            {(ano !== hoje.getFullYear() || mes !== hoje.getMonth()) && (
              <button onClick={() => { setAno(hoje.getFullYear()); setMes(hoje.getMonth()) }}
                className="rounded-lg border border-white/20 px-2.5 py-1 text-[12px] text-white/80 hover:bg-white/10">Hoje</button>
            )}
          </div>
          <span className="text-sm text-white/70">
            {carregando ? 'Carregando…' : `${doMes.length} evento${doMes.length !== 1 ? 's' : ''}`}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <BotaoAvisos />
            <button onClick={() => setModal({ evento: null, dia: selecionado ?? chaveHoje })}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-semibold text-white shadow hover:bg-indigo-500">
              <Plus size={14} />Novo evento
            </button>
          </div>
        </div>

        {erro && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-600">{erro}</p>}

        <div className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white">
          <div className="grid grid-cols-7 border-b border-gray-200 bg-gray-50">
            {WEEKDAYS.map(w => (
              <div key={w} className="py-2.5 text-center text-[11px] font-semibold uppercase text-gray-500">{w}</div>
            ))}
          </div>
          {semanas.map((semana, wi) => (
            <div key={wi} className="grid grid-cols-7" style={{ borderBottom: wi < semanas.length - 1 ? '1px solid #e5e7eb' : 'none' }}>
              {semana.map((dia, di) => {
                const k = chave(dia)
                const evs = dia ? (porDia[k] ?? []) : []
                const ehHoje = k === chaveHoje
                const ehSel = k === selecionado
                return (
                  <div key={di}
                    onClick={() => dia && setSelecionado(ehSel ? null : k)}
                    onDoubleClick={() => dia && setModal({ evento: null, dia: k })}
                    className="group relative min-h-[84px] cursor-pointer p-1.5 transition-all"
                    style={{
                      borderRight: di < 6 ? '1px solid #e5e7eb' : 'none',
                      background: ehSel ? '#eef2ff' : dia ? '#fff' : '#f9fafb',
                    }}>
                    {dia && (
                      <>
                        <div className="flex items-center justify-between">
                          <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[12px] font-medium ${
                            ehHoje ? 'bg-indigo-500 font-bold text-white' : 'text-gray-700'}`}>{dia}</span>
                          <button aria-label="Novo evento neste dia"
                            onClick={e => { e.stopPropagation(); setModal({ evento: null, dia: k }) }}
                            className="hidden h-5 w-5 items-center justify-center rounded text-gray-400 hover:bg-indigo-50 hover:text-indigo-600 group-hover:flex">
                            <Plus size={12} />
                          </button>
                        </div>
                        <div className="mt-1 flex flex-col gap-0.5">
                          {evs.slice(0, 3).map(ev => {
                            const c = TIPOS[ev.tipo]
                            return (
                              <button key={ev.id}
                                onClick={e => { e.stopPropagation(); setModal({ evento: ev, dia: k }) }}
                                className="truncate rounded px-1 py-0.5 text-left text-[10px] font-medium hover:brightness-95"
                                style={{ background: c.bg, color: c.color }}>
                                {hora(ev.inicio)} {ev.titulo}
                              </button>
                            )
                          })}
                          {evs.length > 3 && <span className="text-[10px] text-gray-400">+{evs.length - 3}</span>}
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-white/60">Clique num dia para ver os eventos · duplo clique ou “+” para marcar · clique no evento para editar</p>
      </div>

      {selecionado && (
        <div className="flex w-72 shrink-0 flex-col overflow-hidden border-l border-gray-200 bg-gray-50">
          <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
            <div>
              <p className="text-[13px] font-semibold text-gray-800">
                {Number(selecionado.slice(8))} de {MONTHS[Number(selecionado.slice(5, 7)) - 1]}
              </p>
              <p className="text-[11px] text-gray-400">{doDia.length} evento{doDia.length !== 1 ? 's' : ''}</p>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => setModal({ evento: null, dia: selecionado })}
                className="flex items-center gap-1 rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500">
                <Plus size={11} />Marcar
              </button>
              <button onClick={() => setSelecionado(null)} className="p-1 text-gray-400 hover:text-gray-600"><X size={13} /></button>
            </div>
          </div>
          <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
            {doDia.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-400">Nada marcado</p>
            ) : doDia.map(ev => {
              const c = TIPOS[ev.tipo]; const Icon = c.icon
              const lembrete = LEMBRETES.find(l => l.valor === ev.lembrete_min)?.rotulo
              return (
                <button key={ev.id} onClick={() => setModal({ evento: ev, dia: selecionado })}
                  className="rounded-xl border border-gray-200 bg-white p-3 text-left hover:border-indigo-300">
                  <div className="mb-1.5 flex items-center gap-2">
                    <div className="flex h-5 w-5 items-center justify-center rounded-md" style={{ background: c.bg }}>
                      <Icon size={10} strokeWidth={1.8} style={{ color: c.color }} />
                    </div>
                    <span className="text-[11px] font-semibold" style={{ color: c.color }}>{c.label}</span>
                    <span className="ml-auto text-[11px] font-medium text-gray-600">
                      {hora(ev.inicio)}{ev.fim ? `–${hora(ev.fim)}` : ''}
                    </span>
                  </div>
                  <p className="text-[13px] font-semibold text-gray-800">{ev.titulo}</p>
                  {ev.leads?.empresa && <p className="text-[11px] text-indigo-600">{ev.leads.empresa}</p>}
                  {ev.local && <p className="truncate text-[11px] text-gray-500">{ev.local}</p>}
                  {lembrete && <p className="mt-1 flex items-center gap-1 text-[10px] text-gray-400"><Bell size={9} />{lembrete}</p>}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {modal && (
        <ModalEvento evento={modal.evento} diaInicial={modal.dia}
          onFechar={() => setModal(null)} onSalvo={salvo} />
      )}
    </div>
  )
}
