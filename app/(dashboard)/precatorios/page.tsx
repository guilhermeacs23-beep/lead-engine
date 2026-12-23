'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { abrirOperacao, formatarCnj, listarElegiveis, precatoriosNoFunil, ROTULO_NATUREZA, souMembro, type Elegivel } from '@/lib/precatorios'
import { formatCurrency, formatCurrencyShort } from '@/lib/utils'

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

  const ufs = useMemo(() => Array.from(new Set(itens.map(ufDe))).sort(), [itens])
  const vistos = itens.filter(i => (!uf || ufDe(i) === uf) && (!busca || (i.ente + formatarCnj(i.numero_cnj)).toLowerCase().includes(busca.toLowerCase())))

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
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-5 py-4">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Precatórios milionários</h1>
          <p className="mt-1 text-sm text-gray-600">{vistos.length} créditos, {formatCurrencyShort(vistos.reduce((s, i) => s + Number(i.valor), 0))} em aberto</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input aria-label="Buscar devedor ou número" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Devedor ou número" className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900" />
          <select aria-label="Estado" value={uf} onChange={e => setUf(e.target.value)} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900"><option value="">Todos os estados</option>{ufs.map(u => <option key={u}>{u}</option>)}</select>
          <Link href="/pipeline?funil=precatorios" className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-semibold text-white">Abrir funil</Link>
        </div>
      </div>
      {erro && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-4 py-2 text-sm font-medium text-red-700">{erro}</p>}
      <div className="overflow-x-auto rounded-xl bg-white">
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
