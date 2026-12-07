-- 0051 — Acquisto come azienda e ritenuta d'acconto al pagamento.
--
-- I dati per il documento si salvano una volta e si ripropongono: da società (partita IVA verificata) o da privato
-- che chiede fattura o ricevuta. Li scrive solo il server (funzione `vat-check`): se l'app potesse scriverli,
-- «società» diventerebbe uno sconto del 20% self-service. Sul pagamento restano congelati (colonne della 0050,
-- più codice fiscale, indirizzo, PEC e documento chiesto). Sicura da rieseguire.

create table if not exists client_billing_profiles (
  user_id         uuid not null references profiles(id) on delete cascade,
  kind            text not null check (kind in ('privato', 'societa')),
  billing_name    text not null,                 -- ragione sociale, o nome e cognome
  email           text not null,                 -- dove mandare fattura o ricevuta
  tax_code        text not null check (tax_code ~ '^([0-9]{11}|[A-Z0-9]{16})$'),
  vat_number      text check (vat_number ~ '^[0-9]{11}$'),
  street          text not null,
  postal_code     text not null check (postal_code ~ '^[0-9]{5}$'),
  city            text not null,
  province        text not null check (province ~ '^[A-Z]{2}$'),
  sdi_code        text check (sdi_code is null or sdi_code ~ '^[A-Z0-9]{7}$'),
  pec             text,
  doc_request     text not null default 'fattura' check (doc_request in ('fattura', 'ricevuta')),
  vat_checked_at  timestamptz,
  use_by_default  boolean not null default true, -- società: compro così · privato: chiedo il documento
  updated_at      timestamptz not null default now(),
  primary key (user_id, kind),
  check (kind = 'privato' or (vat_number is not null and vat_checked_at is not null and (sdi_code is not null or pec is not null)))
);
alter table client_billing_profiles enable row level security;
drop policy if exists client_billing_profiles_read on client_billing_profiles;
create policy client_billing_profiles_read on client_billing_profiles for select to authenticated using (user_id = auth.uid());

alter table payments
  add column if not exists client_pec text,
  add column if not exists client_email text,
  add column if not exists client_billing_address text,
  add column if not exists client_tax_code text,
  add column if not exists client_doc_request text;

-- Quello che serve al checkout per mostrare l'importo giusto: il venditore subisce ritenuta? l'acquisto come azienda
-- verso di lui è permesso? le mance saranno disattivate? può emettere fattura?
create or replace function checkout_info(p_seller uuid)
returns table (withholding boolean, business_blocked boolean, tips_disabled boolean, vat_rate numeric, invoice_available boolean)
language sql stable security definer set search_path = public as $$
  with f as (select coalesce((select withholding from seller_fiscal_profile(p_seller)), false) as w)
  select f.w,
         f.w and coalesce((select (value #>> '{}')::boolean from app_settings where key = 'block_business_on_withholding'), false),
         f.w and coalesce((select (value #>> '{}')::boolean from app_settings where key = 'tips_disabled_on_withholding'), true),
         coalesce(seller_pricing_vat_rate(p_seller), 0),
         coalesce((select doc_type <> 'ricevuta_occasionale' from seller_fiscal_profile(p_seller)), true)
    from f;
$$;
revoke execute on function checkout_info(uuid) from public, anon;
grant execute on function checkout_info(uuid) to authenticated;

-- Mancia di un'azienda con ritenuta: il documento è sull'importo intero, non sul netto incassato.
create or replace function fiscal_doc_on_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_total integer;
  v_charged integer;
begin
  if new.status <> 'captured' or old.status = 'captured' or new.call_id is not null then return new; end if;
  v_charged := coalesce(nullif(new.captured_cents, 0), new.amount_cents);
  if new.booking_id is not null then
    select price_cents + extra_cents into v_total from bookings where id = new.booking_id;
    perform fiscal_doc_create('booking', new.booking_id, new, v_total, v_charged, new.withholding_cents);
  elsif new.package_id is not null then
    select sum(price_cents + extra_cents)::integer into v_total from bookings where package_id = new.package_id;
    perform fiscal_doc_create('package', new.package_id, new, v_total, v_charged, new.withholding_cents);
  elsif new.tip_booking_id is not null or new.tip_call_id is not null then
    perform fiscal_doc_create('tip', new.id, new, v_charged + new.withholding_cents, v_charged, new.withholding_cents);
  end if;
  return new;
end $$;

-- Rimborso parziale prima del rilascio: la ritenuta del documento scende in proporzione al totale.
create or replace function fiscal_doc_scale_withholding() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.total_cents <> old.total_cents and old.total_cents > 0 then
    new.withholding_cents := round(old.withholding_cents::numeric * new.total_cents / old.total_cents)::integer;
  end if;
  return new;
end $$;
drop trigger if exists fiscal_doc_scale_withholding on fiscal_documents;
create trigger fiscal_doc_scale_withholding before update of total_cents on fiscal_documents
  for each row execute function fiscal_doc_scale_withholding();
