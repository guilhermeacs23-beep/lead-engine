import { supabase } from './supabase'
import type { Pagador } from './calculadora-cessao'

/** Funil de precatórios. As regras de avanço ficam no banco (gatilho prec_funil_guarda). */
export const SEGMENTO_PRECATORIO = 'precatorio'

export const ETAPAS_PRECATORIO = [
  { id: 'minerado',        title: '1. Minerado',             curto: 'Minerado',   color: '#7c3aed', fixed: true },
  { id: 'em_prospeccao',   title: '2. Em prospecção',        curto: 'Prospecção', color: '#2563eb', fixed: true },
  { id: 'documentacao',    title: '3. Documentação',         curto: 'Documentos', color: '#0369a1', fixed: true },
  { id: 'em_cotacao',      title: '4. Em cotação no FIDC',   curto: 'Cotação',    color: '#d97706', fixed: true },
  { id: 'proposta_aceita', title: '5. Proposta aceita',      curto: 'Aceita',     color: '#db2777', fixed: true },
  { id: 'cartorio',        title: '6. Cartório / Escritura', curto: 'Cartório',   color: '#0f766e', fixed: true },
  { id: 'liquidado',       title: '7. Liquidado',            curto: 'Liquidado',  color: '#059669', fixed: true },
  { id: 'descartado',      title: '8. Descartado',           curto: 'Descartado', color: '#dc2626', fixed: true },
]

export const ehPrecatorio = (l?: { segmento?: string | null } | null) => l?.segmento === SEGMENTO_PRECATORIO

export const ROTULO_NATUREZA: Record<string, string> = { alimentar: 'Alimentar', comum: 'Comum', nao_informada: 'Não informada' }
export const formatarCnj = (d: string) => d.replace(/^(\d{7})(\d{2})(\d{4})(\d)(\d{2})(\d{4})$/, '$1-$2.$3.$4.$5.$6')

export interface Elegivel {
  precatorio_id: string; tribunal: string; numero_cnj: string; numero_oficio: string | null
  ente: string; esfera: string; natureza: string; ano_orcamento: number | null; posicao_fila: number | null
  valor: number; score: number; score_detalhe: Record<string, number>
}

export interface Precatorio {
  id: string; tribunal: string; numero_cnj: string; numero_oficio: string | null; natureza: string; preferencia: string | null
  ano_orcamento: number | null; posicao_fila: number | null; valor_face: number | null; valor_saldo: number | null
  data_base: string | null; status_pagamento: string; honorarios_destacados: boolean | null; visto_na_lista_em: string | null
  prec_entes: { nome: string } | null
}

export interface Operacao {
  id: string; lead_id: string; precatorio_id: string; credor_id: string | null; documentos_ok: boolean
  prec_precatorios: Precatorio; prec_credores: { id: string; nome: string; tipo: string; bloqueado_em: string | null } | null
}

export interface Fidc { id: string; razao_social: string; dias_protecao: number }
export interface Protecao { id: string; fidc_id: string; registrado_em: string; vence_em: string; comprovante: string; prec_fidcs: { razao_social: string } | null }

export interface Cotacao {
  id: string; fidc_id: string; status: string; valor_atualizado: number
  desc_ir: number; desc_pss: number; desc_honorarios_destacados: number; desc_outros: number
  fracao: number; teto_fidc: number; preco_cedente: number
  honorario_fixo: number; honorario_pago_por: Pagador; honorario_informado_em: string | null
  custos_cartorio: number; custos_pagos_por: Pagador
}

export interface Formalizacao {
  operacao_id: string; comunicacao_notarial_em: string | null; comunicacao_notarial_aplicavel: boolean; escritura_em: string | null
  registro_eletronico_em: string | null; central_nacional_em: string | null; ente_comunicado_em: string | null
  homologada_em: string | null; sem_vinculo_advogado: boolean; honorario_recebido_em: string | null
}

type Resposta = { error: { message: string } | null }
/** Devolve a mensagem de erro do banco, ou null se deu certo. */
export async function erroDe(p: PromiseLike<Resposta>): Promise<string | null> {
  const { error } = await p
  if (!error) return null
  if (error.message.includes('aceite_exige_transparencia')) return 'Informe o honorário ao cedente antes de aceitar.'
  if (error.message.includes('aceite_cabe_no_teto')) return 'A operação passa do teto do FIDC.'
  if (error.message.includes('prec_formalizacoes_check')) return 'Registre a escritura antes da homologação.'
  if (error.message.includes('duplicate key')) return 'Esse cadastro já existe.'
  return error.message
}

export async function souMembro(): Promise<boolean> {
  const { data, error } = await supabase.from('prec_membros').select('user_id').maybeSingle()
  return !error && !!data
}

export async function listarElegiveis(): Promise<{ itens: Elegivel[]; erro: string | null }> {
  const { data, error } = await supabase.from('prec_v_elegiveis').select('*').order('valor', { ascending: false }).limit(1000)
  return { itens: (data ?? []) as Elegivel[], erro: error?.message ?? null }
}

export async function precatoriosNoFunil(): Promise<Set<string>> {
  const { data } = await supabase.from('prec_operacoes').select('precatorio_id, leads!inner(status)').not('leads.status', 'in', '(descartado,liquidado)')
  return new Set((data ?? []).map((o: { precatorio_id: string }) => o.precatorio_id))
}

export const abrirOperacao = (id: string) => erroDe(supabase.rpc('prec_abrir_operacao', { p_precatorio: id }))
export const registrarOptOut = (credor: string) => erroDe(supabase.rpc('prec_registrar_opt_out', { p_credor: credor, p_motivo: 'Pedido do titular' }))

export async function carregarOperacao(leadId: string) {
  const { data: op, error } = await supabase.from('prec_operacoes')
    .select('*, prec_precatorios(*, prec_entes(nome)), prec_credores(id, nome, tipo, bloqueado_em)').eq('lead_id', leadId).maybeSingle()
  if (error || !op) return { erro: error?.message ?? 'Operação não encontrada', op: null, fidcs: [], protecoes: [], cotacao: null, formal: null }
  const [f, p, c, z] = await Promise.all([
    supabase.from('prec_fidcs').select('id, razao_social, dias_protecao').eq('ativo', true).order('razao_social'),
    supabase.from('prec_protecoes').select('*, prec_fidcs(razao_social)').eq('operacao_id', op.id).order('vence_em', { ascending: false }),
    supabase.from('prec_cotacoes').select('*').eq('operacao_id', op.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('prec_formalizacoes').select('*').eq('operacao_id', op.id).maybeSingle(),
  ])
  return {
    erro: null, op: op as Operacao, fidcs: (f.data ?? []) as Fidc[], protecoes: (p.data ?? []) as Protecao[],
    cotacao: c.data as Cotacao | null, formal: z.data as Formalizacao | null,
  }
}

/** Move o cartão. O banco recusa se a etapa anterior não estiver comprovada, e a mensagem volta para a tela. */
export async function moverEtapaPrecatorio(id: string, para: string, de?: string, motivo?: string): Promise<string | null> {
  const erro = await erroDe(supabase.from('leads').update({ status: para, ...(motivo ? { motivo_descarte: motivo } : {}) }).eq('id', id))
  if (erro) return erro
  await supabase.from('pipeline_historico').insert({ lead_id: id, etapa_de: de ?? null, etapa_para: para })
  return null
}
