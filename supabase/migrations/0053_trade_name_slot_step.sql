-- 0053 — Nome commerciale del venditore e passo degli orari prenotabili.
-- trade_name: insegna facoltativa (libero professionista, ditta individuale, società, associazione; non il privato).
--   Si mostra sul profilo pubblico sopra il nome della persona. Nei documenti fiscali resta il nome legale.
-- slot_step_min: ogni quanti minuti partono gli orari prenotabili del venditore (prima erano ogni ora in punto).
-- Tutte e due servono ai clienti, quindi sono colonne pubbliche (regola della 0049). Sicura da rieseguire.

alter table profiles
  add column if not exists trade_name text check (trade_name is null or char_length(trade_name) between 2 and 80),
  add column if not exists slot_step_min smallint not null default 15 check (slot_step_min in (5, 15, 30, 45, 60, 75));

grant select (trade_name, slot_step_min) on profiles to anon, authenticated;
