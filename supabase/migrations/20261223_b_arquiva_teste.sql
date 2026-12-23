-- Tira da tela os leads e o Recap de teste. A cópia fica no schema `arquivo`, fora da API.
create schema if not exists arquivo;
revoke all on schema arquivo from public, anon, authenticated;
create table arquivo.clientes_recap_20261223 as table public.clientes_recap;
create table arquivo.leads_20261223 as select * from public.leads where not em_pipeline;
create table arquivo.atividades_20261223 as select a.* from public.atividades a join public.leads l on l.id = a.lead_id where not l.em_pipeline;
create table arquivo.pipeline_historico_20261223 as select h.* from public.pipeline_historico h join public.leads l on l.id = h.lead_id where not l.em_pipeline;
do $$ begin
  if (select count(*) from arquivo.clientes_recap_20261223) <> (select count(*) from public.clientes_recap)
     or (select count(*) from arquivo.leads_20261223) <> (select count(*) from public.leads where not em_pipeline) then
    raise exception 'cópia incompleta'; end if;
end $$;
delete from public.leads where not em_pipeline;
delete from public.clientes_recap;
-- Sem isto o Recap se enche de novo: a sincronização roda quatro vezes por dia.
select cron.alter_job(jobid, active := false) from cron.job where jobname = 'sync-clientes-recap';
