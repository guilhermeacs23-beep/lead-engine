'use client'
import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { calcularCessao, type EntradaCessao, type Pagador } from '@/lib/calculadora-cessao'
import {
  carregarOperacao, erroDe, formatarCnj, registrarOptOut, ROTULO_NATUREZA,
  type Cotacao, type Fidc, type Formalizacao, type Operacao, type Protecao,
} from '@/lib/precatorios'

const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = (iso: string) => new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const diasAte = (iso: string) => Math.round((Date.parse(iso) - Date.parse(hoje())) / 86400000)
/** "1.234.567,89" -> 1234567.89 */
const numero = (t: string) => { const n = Number(t.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }
const texto = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })

const campo: React.CSSProperties = { background: '#f9fafb', border: '1px solid #e5e7eb', color: '#111827' }
const botao = 'rounded-lg px-3 py-2 text-xs font-semibold transition-all disabled:opacity-40'
const primario: React.CSSProperties = { background: '#6366f1', color: '#fff' }
const neutro: React.CSSProperties = { background: '#f3f4f6', color: '#374151', border: '1px solid #e5e7eb' }

const ETAPAS_FORMAIS: [keyof Formalizacao, string][] = [
  ['comunicacao_notarial_em', 'Comunicação notarial de negociação'], ['escritura_em', 'Escritura pública'],
  ['registro_eletronico_em', 'Registro eletrônico'], ['central_nacional_em', 'Central Nacional de Cessões'],
  ['ente_comunicado_em', 'Ente devedor comunicado (União: AGU)'], ['homologada_em', 'Homologação pelo tribunal'],
  ['honorario_recebido_em', 'Honorário recebido, nota emitida'],
]

type Valores = Record<'valorAtualizado' | 'ir' | 'pss' | 'honorariosDestacados' | 'outros' | 'fracao' | 'tetoFidc' | 'precoCedente' | 'honorarioFixo' | 'custosCartorio', string>
const ROTULOS: [keyof Valores, string][] = [
  ['valorAtualizado', 'Valor atualizado'], ['fracao', 'Fração cedida (%)'], ['ir', 'IR estimado'], ['pss', 'PSS estimado'],
  ['honorariosDestacados', 'Honorários destacados'], ['outros', 'Penhoras e cessões'],
  ['tetoFidc', 'Teto do FIDC, tudo incluído'], ['precoCedente', 'Preço ao cedente'],
  ['honorarioFixo', 'Nosso honorário (valor fixo)'], ['custosCartorio', 'Cartório e registro'],
]

export function PainelPrecatorio({ leadId }: { leadId: string }) {
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [op, setOp] = useState<Operacao | null>(null)
  const [fidcs, setFidcs] = useState<Fidc[]>([])
  const [protecoes, setProtecoes] = useState<Protecao[]>([])
  const [cotacao, setCotacao] = useState<Cotacao | null>(null)
  const [formal, setFormal] = useState<Formalizacao | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const [nomeCredor, setNomeCredor] = useState('')
  const [tipoCredor, setTipoCredor] = useState<'PF' | 'PJ'>('PF')
  const [confirmaOptOut, setConfirmaOptOut] = useState(false)
  const [fidcId, setFidcId] = useState('')
  const [novoFidc, setNovoFidc] = useState({ nome: '', cnpj: '' })
  const [prazo, setPrazo] = useState(90)
  const [comprovante, setComprovante] = useState('')

  const [v, setV] = useState<Valores | null>(null)
  const [pagaHon, setPagaHon] = useState<Pagador>('fidc')
  const [pagaCustos, setPagaCustos] = useState<Pagador>('fidc')
  const [informado, setInformado] = useState(false)

  const carregar = useCallback(async () => {
    const d = await carregarOperacao(leadId)
    setErro(d.erro); setOp(d.op); setFidcs(d.fidcs); setProtecoes(d.protecoes); setCotacao(d.cotacao); setFormal(d.formal)
    if (d.op) {
      const p = d.op.prec_precatorios, c = d.cotacao
      setFidcId(c?.fidc_id ?? d.protecoes[0]?.fidc_id ?? d.fidcs[0]?.id ?? '')
      setV({
        valorAtualizado: texto(c?.valor_atualizado ?? p.valor_saldo ?? p.valor_face ?? 0), fracao: texto(c?.fracao ?? 100),
        ir: texto(c?.desc_ir ?? 0), pss: texto(c?.desc_pss ?? 0), honorariosDestacados: texto(c?.desc_honorarios_destacados ?? 0),
        outros: texto(c?.desc_outros ?? 0), tetoFidc: texto(c?.teto_fidc ?? 0), precoCedente: texto(c?.preco_cedente ?? 0),
        honorarioFixo: texto(c?.honorario_fixo ?? 0), custosCartorio: texto(c?.custos_cartorio ?? 0),
      })
      setPagaHon(c?.honorario_pago_por ?? 'fidc'); setPagaCustos(c?.custos_pagos_por ?? 'fidc'); setInformado(!!c?.honorario_informado_em)
    }
    setCarregando(false)
  }, [leadId])

  useEffect(() => { setCarregando(true); setConfirmaOptOut(false); carregar() }, [carregar])

  async function executar(acao: () => Promise<string | null>) {
    setOcupado(true); setErro(null)
    const e = await acao()
    if (e) setErro(e); else await carregar()
    setOcupado(false)
  }

  if (carregando) return <div className="flex items-center gap-2 px-5 py-6 text-xs" style={{ color: '#6b7280' }}><Loader2 size={13} className="animate-spin" />Carregando precatório…</div>
  if (!op || !v) return <p className="px-5 py-6 text-xs" style={{ color: '#b91c1c' }}>{erro}</p>

  const p = op.prec_precatorios
  const entrada: EntradaCessao = {
    valorAtualizado: numero(v.valorAtualizado), ir: numero(v.ir), pss: numero(v.pss), honorariosDestacados: numero(v.honorariosDestacados),
    outros: numero(v.outros), fracao: numero(v.fracao), tetoFidc: numero(v.tetoFidc), precoCedente: numero(v.precoCedente),
    honorarioFixo: numero(v.honorarioFixo), honorarioPagoPor: pagaHon, custosCartorio: numero(v.custosCartorio), custosPagosPor: pagaCustos,
  }
  const r = calcularCessao(entrada)
  const preenchida = entrada.tetoFidc > 0 && entrada.precoCedente > 0
  const aceita = cotacao?.status === 'aceita'

  const salvarCredor = () => executar(async () => {
    const { data, error } = await supabase.from('prec_credores').insert({ nome: nomeCredor.trim(), tipo: tipoCredor }).select('id').single()
    if (error) return error.message
    return erroDe(supabase.from('prec_operacoes').update({ credor_id: data.id }).eq('id', op.id))
  })
  const salvarFidc = () => executar(async () => {
    const { data, error } = await supabase.from('prec_fidcs').insert({ razao_social: novoFidc.nome.trim(), cnpj: novoFidc.cnpj.replace(/[^0-9A-Za-z]/g, '').toUpperCase() }).select('id').single()
    if (error) return error.message.includes('cnpj') ? 'Confira o CNPJ do FIDC.' : error.message
    setNovoFidc({ nome: '', cnpj: '' }); setFidcId(data.id)
    return null
  })
  const salvarProtecao = () => executar(async () => {
    const e = await erroDe(supabase.from('prec_protecoes').insert({ operacao_id: op.id, fidc_id: fidcId, validade_dias: prazo, comprovante: comprovante.trim(), registrado_em: hoje() }))
    if (!e) setComprovante('')
    return e
  })
  const salvarCotacao = (status: 'respondida' | 'aceita') => executar(async () => {
    const linha = {
      operacao_id: op.id, fidc_id: fidcId, status, valor_atualizado: entrada.valorAtualizado, desc_ir: entrada.ir, desc_pss: entrada.pss,
      desc_honorarios_destacados: entrada.honorariosDestacados, desc_outros: entrada.outros, fracao: entrada.fracao, teto_fidc: entrada.tetoFidc,
      preco_cedente: entrada.precoCedente, honorario_fixo: entrada.honorarioFixo, honorario_pago_por: pagaHon,
      honorario_informado_em: informado ? cotacao?.honorario_informado_em ?? new Date().toISOString() : null,
      custos_cartorio: entrada.custosCartorio, custos_pagos_por: pagaCustos,
    }
    return erroDe(cotacao ? supabase.from('prec_cotacoes').update(linha).eq('id', cotacao.id) : supabase.from('prec_cotacoes').insert(linha))
  })
  const marcar = (k: keyof Formalizacao, valor: string | boolean | null) => executar(() =>
    // Sem upsert: o Postgres validaria a linha parcial (homologação sem escritura) antes de achar a existente.
    erroDe(formal
      ? supabase.from('prec_formalizacoes').update({ [k]: valor }).eq('operacao_id', op.id)
      : supabase.from('prec_formalizacoes').insert({ operacao_id: op.id, [k]: valor })))

  return (
    <>
      {erro && <p role="alert" className="mx-5 mt-4 rounded-lg px-3 py-2 text-xs font-medium" style={{ background: '#fef2f2', color: '#b91c1c' }}>{erro}</p>}

      <Bloco titulo="Precatório">
        <Linha r="Número">{formatarCnj(p.numero_cnj)}{p.numero_oficio ? ` · ofício ${p.numero_oficio}` : ''}</Linha>
        <Linha r="Devedor">{p.prec_entes?.nome ?? 'Não informado'}</Linha>
        <Linha r="Natureza">{ROTULO_NATUREZA[p.natureza]}{p.preferencia ? ` · ${p.preferencia}` : ''}</Linha>
        <Linha r="Orçamento">{p.ano_orcamento ?? 'Não informado'}{p.posicao_fila ? ` · ${p.posicao_fila}º na fila` : ''}</Linha>
        <Linha r="Saldo">{reais(p.valor_saldo ?? p.valor_face ?? 0)}</Linha>
        <Linha r="Origem">Lista pública do {p.tribunal}{p.visto_na_lista_em ? `, ${dia(p.visto_na_lista_em)}` : ''}</Linha>
      </Bloco>

      <Bloco titulo="Titular do crédito">
        {op.prec_credores ? (
          <>
            <p className="text-xs font-medium" style={{ color: '#111827' }}>{op.prec_credores.nome} ({op.prec_credores.tipo})</p>
            <label className="mt-2 flex items-center gap-2 text-xs" style={{ color: '#374151' }}>
              <input type="checkbox" checked={op.documentos_ok} disabled={ocupado}
                onChange={e => { const ok = e.target.checked; executar(() => erroDe(supabase.from('prec_operacoes').update({ documentos_ok: ok }).eq('id', op.id))) }} />
              Documentos conferidos
            </label>
            {op.prec_credores.bloqueado_em
              ? <p className="mt-2 text-xs font-semibold" style={{ color: '#b91c1c' }}>Contato bloqueado por opt-out</p>
              : confirmaOptOut
                ? <div className="mt-2">
                    <p className="mb-2 text-xs" style={{ color: '#b91c1c' }}>Apaga os contatos, descarta o cartão e bloqueia novas cargas.</p>
                    <div className="flex gap-2">
                      <button className={botao} style={{ background: '#b91c1c', color: '#fff' }} disabled={ocupado} onClick={() => executar(() => registrarOptOut(op.prec_credores!.id))}>Confirmar opt-out</button>
                      <button className={botao} style={neutro} onClick={() => setConfirmaOptOut(false)}>Cancelar</button>
                    </div>
                  </div>
                : <button className="mt-2 text-xs font-medium underline" style={{ color: '#b91c1c' }} onClick={() => setConfirmaOptOut(true)}>Registrar opt-out (LGPD)</button>}
          </>
        ) : (
          <div className="flex gap-2">
            <input aria-label="Nome do titular" value={nomeCredor} onChange={e => setNomeCredor(e.target.value)} placeholder="Nome, conforme os autos" className="min-w-0 flex-1 rounded-lg px-3 py-2 text-xs" style={campo} />
            <select aria-label="Tipo de titular" value={tipoCredor} onChange={e => setTipoCredor(e.target.value as 'PF' | 'PJ')} className="rounded-lg px-2 text-xs" style={campo}><option>PF</option><option>PJ</option></select>
            <button className={botao} style={primario} disabled={ocupado || !nomeCredor.trim()} onClick={salvarCredor}>Salvar</button>
          </div>
        )}
      </Bloco>

      <Bloco titulo="FIDC e proteção do lead">
        {fidcs.length > 0 && (
          <select aria-label="FIDC" value={fidcId} onChange={e => setFidcId(e.target.value)} className="mb-2 w-full rounded-lg px-3 py-2 text-xs" style={campo}>
            {fidcs.map(f => <option key={f.id} value={f.id}>{f.razao_social}</option>)}
          </select>
        )}
        {protecoes.map(x => {
          const d = diasAte(x.vence_em)
          return <p key={x.id} className="mb-1.5 text-xs" style={{ color: '#374151' }}>{x.prec_fidcs?.razao_social}: <strong style={{ color: d < 0 ? '#b91c1c' : d <= 15 ? '#b45309' : '#047857' }}>{d < 0 ? 'vencida' : `${d} dias restantes`}</strong> · {x.comprovante}</p>
        })}
        {fidcId ? (
          <div className="flex gap-2">
            <input aria-label="Comprovante da proteção" value={comprovante} onChange={e => setComprovante(e.target.value)} placeholder="Protocolo ou e-mail de aceite" className="min-w-0 flex-1 rounded-lg px-3 py-2 text-xs" style={campo} />
            <select aria-label="Prazo da proteção" value={prazo} onChange={e => setPrazo(Number(e.target.value))} className="rounded-lg px-2 text-xs" style={campo}><option value={60}>60 dias</option><option value={90}>90 dias</option></select>
            <button className={botao} style={primario} disabled={ocupado || !comprovante.trim()} onClick={salvarProtecao}>Proteger</button>
          </div>
        ) : <p className="mb-2 text-xs" style={{ color: '#6b7280' }}>Cadastre o primeiro FIDC parceiro.</p>}
        <details className="mt-2" open={fidcs.length === 0}>
          <summary className="cursor-pointer text-xs" style={{ color: '#4f46e5' }}>Novo FIDC</summary>
          <div className="mt-2 flex gap-2">
            <input aria-label="Razão social do FIDC" value={novoFidc.nome} onChange={e => setNovoFidc(s => ({ ...s, nome: e.target.value }))} placeholder="Razão social" className="min-w-0 flex-1 rounded-lg px-3 py-2 text-xs" style={campo} />
            <input aria-label="CNPJ do FIDC" value={novoFidc.cnpj} onChange={e => setNovoFidc(s => ({ ...s, cnpj: e.target.value }))} placeholder="CNPJ" className="w-32 rounded-lg px-3 py-2 text-xs" style={campo} />
            <button className={botao} style={neutro} disabled={ocupado || !novoFidc.nome.trim() || !novoFidc.cnpj.trim()} onClick={salvarFidc}>Salvar</button>
          </div>
        </details>
      </Bloco>

      <Bloco titulo="Calculadora da cessão">
        <div className="grid grid-cols-2 gap-2.5">
          {ROTULOS.map(([k, rotulo]) => (
            <label key={k} className="text-[11px]" style={{ color: '#6b7280' }}>{rotulo}
              <input inputMode="decimal" value={v[k]} disabled={aceita} onChange={e => setV(s => s && { ...s, [k]: e.target.value.replace(/[^\d.,]/g, '') })}
                onBlur={() => setV(s => s && { ...s, [k]: texto(numero(s[k])) })}
                className="mt-1 w-full rounded-lg px-3 py-2 text-xs tabular-nums disabled:opacity-60" style={campo} />
            </label>
          ))}
          <QuemPaga rotulo="Honorário pago por" valor={pagaHon} mudar={setPagaHon} travado={aceita} />
          <QuemPaga rotulo="Cartório pago por" valor={pagaCustos} mudar={setPagaCustos} travado={aceita} />
        </div>
        <div className="mt-3 rounded-xl p-3 text-xs" style={{ background: '#eef2ff', color: '#1e1b4b' }}>
          <Total r="Líquido disponível" v={reais(r.liquidoDisponivel)} />
          {preenchida && <>
            <Total r="Deságio" v={`${reais(r.desagio)} (${r.desagioPct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%)`} />
            <Total r="Desembolso do FIDC" v={reais(r.custoTotalFidc)} />
            <Total r="Folga até o teto" v={reais(r.folga)} />
            <Total r="Nosso honorário" v={reais(entrada.honorarioFixo)} />
            <Total r="Cedente recebe" v={reais(r.cedenteRecebe)} forte />
          </>}
        </div>
        {preenchida && r.erros.map(e => <p key={e} className="mt-2 text-xs font-medium" style={{ color: '#b91c1c' }}>{e}</p>)}
        <label className="mt-3 flex items-center gap-2 text-xs" style={{ color: '#374151' }}>
          <input type="checkbox" checked={informado} disabled={aceita} onChange={e => setInformado(e.target.checked)} />Cedente informado do honorário
        </label>
        <div className="mt-3 flex gap-2">
          {aceita
            ? <><span className="self-center text-xs font-semibold" style={{ color: '#047857' }}>Cotação aceita</span><button className={botao} style={neutro} disabled={ocupado} onClick={() => salvarCotacao('respondida')}>Reabrir</button></>
            : <>
                <button className={botao} style={neutro} disabled={ocupado || !preenchida || !fidcId || r.liquidoDisponivel < entrada.precoCedente} onClick={() => salvarCotacao('respondida')}>Salvar cotação</button>
                <button className={botao} style={primario} disabled={ocupado || !preenchida || !fidcId || r.erros.length > 0} onClick={() => salvarCotacao('aceita')}>Marcar como aceita</button>
              </>}
        </div>
        {!fidcId && <p className="mt-2 text-xs" style={{ color: '#6b7280' }}>Escolha um FIDC para salvar a cotação.</p>}
      </Bloco>

      <Bloco titulo="Formalização">
        {ETAPAS_FORMAIS.map(([k, rotulo]) => {
          const data = formal?.[k] as string | null | undefined
          return (
            <label key={k} className="mb-2 flex items-center gap-2 text-xs" style={{ color: '#374151' }}>
              <input type="checkbox" checked={!!data} disabled={ocupado} onChange={e => marcar(k, e.target.checked ? hoje() : null)} />
              <span className="flex-1">{rotulo}</span>{data && <span style={{ color: '#6b7280' }}>{dia(data)}</span>}
            </label>
          )
        })}
        <label className="mb-2 flex items-center gap-2 text-xs" style={{ color: '#374151' }}>
          <input type="checkbox" checked={formal?.comunicacao_notarial_aplicavel === false} disabled={ocupado} onChange={e => marcar('comunicacao_notarial_aplicavel', !e.target.checked)} />
          Comunicação notarial não se aplica
        </label>
        <label className="flex items-center gap-2 text-xs" style={{ color: '#374151' }}>
          <input type="checkbox" checked={!!formal?.sem_vinculo_advogado} disabled={ocupado} onChange={e => marcar('sem_vinculo_advogado', e.target.checked)} />
          Comprador sem vínculo com o advogado do processo
        </label>
      </Bloco>
    </>
  )
}

function Bloco({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="px-5 py-4" style={{ borderBottom: '1px solid #f3f4f6' }}>
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider" style={{ color: '#6b7280' }}>{titulo}</p>
      {children}
    </div>
  )
}
function Linha({ r, children }: { r: string; children: React.ReactNode }) {
  return <div className="mb-2 flex gap-2.5 text-xs"><span className="w-20 flex-shrink-0" style={{ color: '#6b7280' }}>{r}</span><span className="min-w-0 flex-1" style={{ color: '#111827', overflowWrap: 'anywhere' }}>{children}</span></div>
}
function Total({ r, v, forte }: { r: string; v: string; forte?: boolean }) {
  return <div className={`flex justify-between gap-3 py-1 tabular-nums ${forte ? 'mt-1 border-t border-indigo-200 pt-2 text-sm font-bold' : ''}`}><span>{r}</span><span className={forte ? '' : 'font-semibold'}>{v}</span></div>
}
function QuemPaga({ rotulo, valor, mudar, travado }: { rotulo: string; valor: Pagador; mudar: (p: Pagador) => void; travado: boolean }) {
  return (
    <label className="text-[11px]" style={{ color: '#6b7280' }}>{rotulo}
      <select value={valor} disabled={travado} onChange={e => mudar(e.target.value as Pagador)} className="mt-1 w-full rounded-lg px-3 py-2 text-xs disabled:opacity-60" style={campo}>
        <option value="fidc">FIDC</option><option value="cedente">Cedente</option>
      </select>
    </label>
  )
}
