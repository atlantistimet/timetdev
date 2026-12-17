-- 0054 — Costi aggiuntivi del luogo: trasferta a domicilio e ricezione presso il luogo del venditore, con importi diversi.
-- Nel profilo stanno gli importi di partenza (travel_fee_cents c'era già; space_fee_cents è nuovo). Ogni servizio li usa
-- così come sono, oppure ne ha di propri: null sul servizio = «usa quello del profilo».
-- Prima il costo della sede stava solo sul servizio (0 = gratis) e quello della trasferta solo sul profilo: i servizi
-- con sede a 0 passano a null, che con il profilo a 0 vuol dire sempre gratis, quindi nulla cambia per i prezzi.
-- space_fee_cents del profilo è colonna pubblica (regola della 0049). Sicura da rieseguire.

alter table profiles
  add column if not exists space_fee_cents integer not null default 0 check (space_fee_cents >= 0 and space_fee_cents <= 100000);
grant select (space_fee_cents) on profiles to anon, authenticated;

alter table services
  add column if not exists travel_fee_cents integer check (travel_fee_cents is null or (travel_fee_cents >= 0 and travel_fee_cents <= 100000));
alter table services alter column space_fee_cents drop not null;
alter table services alter column space_fee_cents drop default;
update services set space_fee_cents = null where space_fee_cents = 0;
