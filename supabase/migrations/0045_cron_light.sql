-- 0045 — Meno scritture su disco dai lavori programmati (avviso «Disk IO Budget» di Supabase, 26 novembre 2026).
--  1) `sweep-calls` chiama l'edge function solo se c'è qualcosa da controllare: una chiamata viva o conclusa con soldi
--     da sistemare. Prima partiva ogni minuto anche a vuoto (circa 1.400 richieste al giorno).
--  2) Lo storico dei lavori (`cron.job_run_details`) non cresce più: ogni giorno si tiene solo l'ultimo giorno.
-- Il comando del lavoro contiene il segreto dei cron: NON si riscrive qui (il repository è pubblico). La migrazione legge il comando
-- già salvato in `cron.job` e gli aggiunge soltanto la condizione; è sicura da rieseguire (non la aggiunge due volte).

do $$
declare
  cmd text;
  gate constant text := ' where exists (select 1 from public.calls where status in (''awaiting_payment'', ''ringing'', ''active'')'
    || ' or (settled_at is null and status in (''ended'', ''missed'', ''declined'', ''cancelled'')))';
begin
  select command into cmd from cron.job where jobname = 'sweep-calls';
  if cmd is null then
    raise notice 'sweep-calls non trovato: niente da fare';
  elsif position('public.calls' in cmd) > 0 then
    raise notice 'sweep-calls già con la condizione';
  else
    perform cron.alter_job(
      (select jobid from cron.job where jobname = 'sweep-calls'),
      command := regexp_replace(cmd, '[;\s]+$', '') || gate
    );
  end if;
end $$;

-- pulizia giornaliera dello storico dei lavori (alle 03:17 UTC); con lo stesso nome il lavoro si aggiorna, non si duplica
select cron.schedule(
  'cleanup-cron-history',
  '17 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '1 day'$$
);
