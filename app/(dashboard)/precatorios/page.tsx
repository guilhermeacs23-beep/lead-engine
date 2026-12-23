'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { abrirOperacao, formatarCnj, listarElegiveis, precatoriosNoFunil, ROTULO_NATUREZA, souMembro, type Elegivel } from '@/lib/precatorios'
import { formatCurrency } from '@/lib/utils'
import { MapaEstados, milhoes, NOMES_ESTADOS, type TotalEstado } from '@/components/precatorios/mapa-estados'

const ufDe = (e: Elegivel) => /\/([A-Z]{2})$/.exec(e.ente)?.[1]
  ?? ({ 'ESTADO DO PARANÁ': 'PR', 'ESTADO DE SANTA CATARINA': 'SC', 'ESTADO DO RIO GRANDE DO SUL': 'RS', 'ESTADO DE SÃO PAULO': 'SP' } as Record<string, string>)[e.ente] ?? 'Outros'

export default function PrecatoriosPage() {
  const [membro, setMembro] = useState<boolean | null>(null)
  const [itens, setItens] = useState<Elegivel[]>([])
  const [noFunil, setNoFunil] = useState<Set<string>>(new Set())
  const [uf, setUf] = useState('')
  const [busca, setBusca] = useState('')
  const [abrindo, setAbrindo] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const ok = await souMembro()
    if (ok) {
      const [e, f] = await Promise.all([listarElegiveis(), precatoriosNoFunil()])
      setItens(e.itens); setErro(e.erro); setNoFunil(f)
    }
    setMembro(ok)
  }, [])
  useEffect(() => { carregar() }, [carregar])

  const totais = useMemo(() => {
    const t: Record<string, TotalEstado> = {}
    itens.forEach(i => { const u = ufDe(i); (t[u] ??= { valor: 0, qtd: 0 }).valor += Number(i.valor); t[u].qtd++ })
    return t
  }, [itens])
  // Do estado escolhido (ou de todos), sempre do maior para o menor.
  const doEstado = useMemo(() => itens.filter(i => !uf || ufDe(i) === uf).sort((a, b) => Number(b.valor) - Number(a.valor)), [itens, uf])
  const vistos = doEstado.filter(i => !busca || (i.ente + formatarCnj(i.numero_cnj)).toLowerCase().includes(busca.toLowerCase()))
  const soma = doEstado.reduce((s, i) => s + Number(i.valor), 0)
  const devedores = useMemo(() => {
    const m = new Map<string, TotalEstado>()
    doEstado.forEach(i => { const x = m.get(i.ente) ?? { valor: 0, qtd: 0 }; x.valor += Number(i.valor); x.qtd++; m.set(i.ente, x) })
    return Array.from(m).sort((a, b) => b[1].valor - a[1].valor).slice(0, 6)
  }, [doEstado])

  async function levar(id: string) {
    setAbrindo(id); setErro(null)
    const e = await abrirOperacao(id)
    if (e) setErro(e); else setNoFunil(s => new Set(s).add(id))
    setAbrindo(null)
  }

  if (membro === null) return <div className="flex h-full items-center justify-center gap-2 text-sm text-gray-500"><Loader2 size={16} className="animate-spin" />Carregando precatórios…</div>
  if (!membro) return <p className="m-6 rounded-xl bg-white p-10 text-center text-sm text-gray-700">Seu usuário não tem acesso aos precatórios.</p>

  return (
    <div className="p-4 md:p-6">
      <div className="mb-4 grid gap-6 rounded-xl bg-white p-5 lg:grid-cols-[400px_minmax(0,1fr)]">
        <MapaEstados totais={totais} selecionado={uf} onSelecionar={setUf} />
        <div className="flex min-w-0 flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold text-gray-900">Precatórios milionários</h1>
              <p className="mt-1 text-sm text-gray-600">{uf ? NOMES_ESTADOS[uf] ?? uf : 'Todos os estados. Clique no mapa para filtrar.'}</p>
            </div>
            <div className="flex gap-2">
              {uf && <button onClick={() => setUf('')} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700">Ver todos</button>}
              <Link href="/pipeline?funil=precatorios" className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-semibold text-white">Abrir funil</Link>
            </div>
          </div>
          <dl className="mt-5 flex flex-wrap gap-x-10 gap-y-3" aria-live="polite">
            <Numero rotulo="Em aberto" valor={milhoes(soma)} />
            <Numero rotulo="Precatórios" valor={String(doEstado.length)} />
            <Numero rotulo="Maior crédito" valor={doEstado[0] ? milhoes(Number(doEstado[0].valor)) : 'R$ 0'} />
          </dl>
          <h2 className="mb-2 mt-6 text-sm font-semibold text-gray-700">Maiores devedores</h2>
          <ul className="space-y-2.5">
            {devedores.map(([nome, t]) => (
              <li key={nome}>
                <div className="flex justify-between gap-3 text-sm text-gray-800"><span className="truncate" title={nome}>{nome}</span><span className="whitespace-nowrap tabular-nums"><strong>{milhoes(t.valor)}</strong> · {t.qtd}</span></div>
                <div className="mt-1 h-1.5 rounded-full bg-gray-100"><div className="h-full rounded-full bg-indigo-500" style={{ width: `${Math.max(1, t.valor / devedores[0][1].valor * 100)}%` }} /></div>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {erro && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-4 py-2 text-sm font-medium text-red-700">{erro}</p>}
      <div className="overflow-x-auto rounded-xl bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <p className="text-sm font-semibold text-gray-800">{uf ? NOMES_ESTADOS[uf] ?? uf : 'Todos os estados'}: {vistos.length} {vistos.length === 1 ? 'precatório' : 'precatórios'}, do maior para o menor</p>
          <input aria-label="Buscar devedor ou número" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Devedor ou número" className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900" />
        </div>
        <table className="w-full min-w-[860px] text-sm text-gray-800">
          <thead className="bg-gray-50 text-left text-xs text-gray-600">
            <tr>{['Devedor', 'Tribunal', 'Natureza', 'Orçamento', 'Fila', 'Saldo', 'Score', ''].map(t => <th key={t} className="px-4 py-3 font-semibold">{t}</th>)}</tr>
          </thead>
          <tbody>
            {vistos.map(i => (
              <tr key={i.precatorio_id} className="border-t border-gray-100">
                <td className="px-4 py-3"><p className="font-medium text-gray-900">{i.ente}</p><p className="text-xs text-gray-500">{formatarCnj(i.numero_cnj)}</p></td>
                <td className="px-4 py-3">{i.tribunal}</td>
                <td className="px-4 py-3">{ROTULO_NATUREZA[i.natureza]}</td>
                <td className="px-4 py-3">{i.ano_orcamento}</td>
                <td className="px-4 py-3">{i.posicao_fila ? `${i.posicao_fila}º` : ''}</td>
                <td className="px-4 py-3 font-semibold tabular-nums">{formatCurrency(Number(i.valor))}</td>
                <td className="px-4 py-3" title={Object.entries(i.score_detalhe).map(([k, n]) => `${k.replace('_', ' ')}: ${n}`).join('\n')}>{i.score}</td>
                <td className="px-4 py-3 text-right">
                  {noFunil.has(i.precatorio_id)
                    ? <span className="text-xs font-semibold text-emerald-700">No funil</span>
                    : <button disabled={abrindo === i.precatorio_id} onClick={() => levar(i.precatorio_id)} className="whitespace-nowrap rounded-lg bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 disabled:opacity-50">Levar ao funil</button>}
                </td>
              </tr>
            ))}
            {vistos.length === 0 && <tr><td colSpan={8} className="px-4 py-12 text-center text-gray-500">Nenhum precatório com esse filtro.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Numero({ rotulo, valor }: { rotulo: string; valor: string }) {
  return <div><dt className="text-xs text-gray-600">{rotulo}</dt><dd className="text-2xl font-bold tabular-nums text-gray-900">{valor}</dd></div>
}
