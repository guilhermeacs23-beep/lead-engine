'use client'
import { CONTORNOS, VIEWBOX_MAPA } from '@/lib/mapa-estados'

export interface TotalEstado { valor: number; qtd: number }

const NOMES: Record<string, string> = { SP: 'São Paulo', PR: 'Paraná', SC: 'Santa Catarina', RS: 'Rio Grande do Sul' }
const CORES: Record<string, { fundo: string; texto: string }> = {
  PR: { fundo: '#ee3a3a', texto: '#ffffff' }, SC: { fundo: '#fb9f3a', texto: '#1f2937' },
  RS: { fundo: '#f3ec3f', texto: '#1f2937' }, SP: { fundo: '#38bdf8', texto: '#0f172a' },
}
const VAZIO = { fundo: '#e5e7eb', texto: '#4b5563' }

export const milhoes = (v: number) => `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: v >= 1e8 ? 0 : 1 })} mi`

export function MapaEstados({ totais, selecionado, onSelecionar }: {
  totais: Record<string, TotalEstado>; selecionado: string; onSelecionar: (uf: string) => void
}) {
  // O estado escolhido é desenhado por último, para o contorno dele ficar por cima dos vizinhos.
  const ordem = Object.keys(CONTORNOS).sort((a, b) => Number(a === selecionado) - Number(b === selecionado))
  return (
    <svg viewBox={VIEWBOX_MAPA} className="mx-auto block h-[400px] w-full max-w-[380px]" role="group" aria-label="Mapa de precatórios por estado">
      {ordem.map(uf => {
        const { d, x, y } = CONTORNOS[uf], t = totais[uf], cor = t ? CORES[uf] : VAZIO
        const ativo = uf === selecionado
        const alternar = () => onSelecionar(ativo ? '' : uf)
        return (
          <g key={uf} role={t ? 'button' : 'img'} tabIndex={t ? 0 : undefined} aria-pressed={t ? ativo : undefined}
            aria-label={t ? `${NOMES[uf]}: ${t.qtd} precatórios, ${milhoes(t.valor)}` : `${NOMES[uf]}: sem dados ainda`}
            onClick={t ? alternar : undefined}
            onKeyDown={t ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternar() } } : undefined}
            className={t ? 'group cursor-pointer outline-none' : ''} style={{ opacity: selecionado && !ativo ? 0.45 : 1, transition: 'opacity .15s' }}>
            <path d={d} fill={cor.fundo} stroke={ativo ? '#111827' : '#ffffff'} strokeWidth={ativo ? 3 : 2.5} strokeLinejoin="round"
              className={t ? 'group-hover:brightness-95 group-focus-visible:stroke-indigo-700' : ''} />
            {uf === 'SC' && t ? (
              // Estado estreito: a sigla fica dentro e os números ao lado, sobre o mar.
              <>
                <text x={245} y={264} textAnchor="middle" fontSize="15" fontWeight="600" fill={cor.texto}>SC</text>
                <rect x={312} y={252} width={118} height={48} fill="transparent" />
                <text x={316} y={273} fill="#1f2937">
                  <tspan x={316} fontSize="20" fontWeight="700">{milhoes(t.valor)}</tspan>
                  <tspan x={316} dy="18" fontSize="14">{t.qtd} {t.qtd === 1 ? 'precatório' : 'precatórios'}</tspan>
                </text>
              </>
            ) : (
              <text x={x} y={y} textAnchor="middle" fill={cor.texto} style={{ pointerEvents: 'none' }}>
                <tspan x={x} dy="-13" fontSize="15" fontWeight="600">{uf}</tspan>
                <tspan x={x} dy="21" fontSize={t ? 20 : 14} fontWeight={t ? 700 : 500}>{t ? milhoes(t.valor) : 'sem dados'}</tspan>
                {t && <tspan x={x} dy="18" fontSize="14">{t.qtd} {t.qtd === 1 ? 'precatório' : 'precatórios'}</tspan>}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}
export { NOMES as NOMES_ESTADOS }
