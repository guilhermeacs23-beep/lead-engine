# Coleta de precatórios

Lê listas públicas, guarda só créditos a partir de `VALOR_MINIMO` (R$ 1 milhão) e atualiza os que já estão no banco.

| Fonte | Situação |
|---|---|
| TRF4 (PR, SC, RS) | automática: `precatorios trf4` |
| TJPR | arquivo exportado do portal: `precatorios tjpr arquivo.csv` (o robots.txt veda robôs na exportação) |
| TRF3 (SP, MS), TJSP, TJRS, TJSC | sem leitor ainda; dependem de um arquivo de exemplo |
| DataJud | desligado: os termos vedam uso comercial sem autorização do CNJ |

`pip install -e ".[dev]"`, copie `.env.example` para `.env` e rode `pytest`.
As regras do banco são testadas por `supabase/tests/precatorios_regras.sql`, sempre em banco de teste.
