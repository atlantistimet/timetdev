-- Ogni servizio può avere il proprio passo degli orari prenotabili; null = quello generale del venditore (profiles.slot_step_min, 0053).
alter table public.services
  add column if not exists slot_step_min smallint
  check (slot_step_min is null or slot_step_min in (5, 15, 30, 45, 60, 75));
