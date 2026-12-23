-- Fecha leitura e escrita sem login. Para quem está logado, nada muda.
do $$ declare t text; begin
  foreach t in array '{leads,atividades,clientes_recap,field_agents,field_locations,field_stops}'::text[] loop
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke truncate, references, trigger on public.%I from authenticated', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (true) with check (true)', t||'_logados', t);
  end loop;
end $$;
drop policy pipeline_historico_all on public.pipeline_historico;
create policy pipeline_historico_logados on public.pipeline_historico for all to authenticated using (true) with check (true);
-- `tarefas` aceitava qualquer um, porque a regra valia para `public` e o tenant é fixo.
alter policy tarefas_all on public.tarefas to authenticated;
