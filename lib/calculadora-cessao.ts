/** Mesma conta das colunas geradas de `cotacoes`. Em centavos inteiros, para não acumular erro de ponto flutuante. */
export type Pagador = 'fidc' | 'cedente'

export interface EntradaCessao {
  valorAtualizado: number; ir: number; pss: number; honorariosDestacados: number; outros: number
  fracao: number            // 0 a 100
  tetoFidc: number          // desembolso máximo aprovado, tudo incluído
  precoCedente: number
  honorarioFixo: number     // sempre em reais: percentual é vedado (Res. CNJ 705/2026, art. 53)
  honorarioPagoPor: Pagador
  custosCartorio: number
  custosPagosPor: Pagador
}

const c = (v: number) => Math.round(v * 100)
const r = (v: number) => v / 100

export function calcularCessao(e: EntradaCessao) {
  const base = c(e.valorAtualizado) - c(e.ir) - c(e.pss) - c(e.honorariosDestacados) - c(e.outros)
  const liquido = Math.round((base * e.fracao) / 100)
  const preco = c(e.precoCedente), hon = c(e.honorarioFixo), custos = c(e.custosCartorio)
  const cedenteRecebe = preco - (e.honorarioPagoPor === 'cedente' ? hon : 0) - (e.custosPagosPor === 'cedente' ? custos : 0)
  const custoFidc = preco + (e.honorarioPagoPor === 'fidc' ? hon : 0) + (e.custosPagosPor === 'fidc' ? custos : 0)
  const folga = c(e.tetoFidc) - custoFidc
  const erros: string[] = []
  if (base <= 0) erros.push('Os descontos passam do valor atualizado.')
  if (preco > liquido) erros.push('O preço é maior que o líquido disponível.')
  if (folga < 0) erros.push('A operação passa do teto do FIDC.')
  if (cedenteRecebe <= 0) erros.push('O cedente não recebe nada.')
  return {
    liquidoDisponivel: r(liquido), desagio: r(liquido - preco), desagioPct: liquido > 0 ? ((liquido - preco) / liquido) * 100 : 0,
    cedenteRecebe: r(cedenteRecebe), custoTotalFidc: r(custoFidc), folga: r(folga), erros,
  }
}
