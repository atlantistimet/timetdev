-- 0046 — «Cosa offri e a chi?»: due o tre frasi del venditore su cosa fa, per chi e come lavora.
-- Si chiede all'ingresso della registrazione venditore, prima dei dati fiscali. Serve a:
--  - Stripe: diventa la descrizione dell'attività (business_profile.product_description), che Stripe altrimenti chiede;
--  - più avanti, proporre una bio e i primi servizi da creare.
-- Sta su profiles (scrive solo il proprietario, policy profiles_update della 0001). È un testo pensato per essere
-- letto: non mettere qui dati privati.
-- Sicura da rieseguire.

alter table profiles
  add column if not exists seller_offer text,
  add column if not exists seller_offer_updated_at timestamptz;

alter table profiles drop constraint if exists profiles_seller_offer_len;
alter table profiles add constraint profiles_seller_offer_len check (
  seller_offer is null or char_length(btrim(seller_offer)) between 20 and 500
);

-- data dell'ultima modifica, messa dal database
create or replace function seller_offer_touch() returns trigger language plpgsql as $$
begin
  if new.seller_offer is distinct from old.seller_offer then
    new.seller_offer_updated_at := now();
  end if;
  return new;
end $$;

drop trigger if exists seller_offer_touch on profiles;
create trigger seller_offer_touch before update of seller_offer on profiles
  for each row execute function seller_offer_touch();
