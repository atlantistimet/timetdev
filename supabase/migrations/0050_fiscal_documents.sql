-- 0050 — Documenti fiscali dei venditori e dati fiscali congelati sui pagamenti.
--
-- Ogni pagamento (prenotazione, pacchetto, chiamata, mancia) porta con sé, dal momento in cui nasce, i dati fiscali
-- del venditore in quel momento: tipo di documento da emettere, aliquota IVA usata nel prezzo, soggezione a ritenuta.
-- Li riempie il database (trigger su `payments`), quindi le funzioni di pagamento non cambiano. Le mance restano
-- righe di `payments` (tip_booking_id / tip_call_id): niente tabella a parte.
--
-- Il documento che il venditore deve rilasciare al cliente nasce dal pagamento, non dalla sessione:
--   prenotazione e pacchetto → pagamento incassato; chiamata al minuto → chiusura dei conti a fine chiamata;
--   mancia → pagamento della mancia.
-- Scadenze: fattura e ricevuta occasionale 12 giorni, documento commerciale 24 ore.
-- Un rimborso prima del rilascio annulla il documento (totale) o ne riduce gli importi (parziale);
-- dopo il rilascio nasce una nota di credito collegata, con 12 giorni di tempo. Il documento originale non si tocca.
--
-- Qui anche: impostazioni dell'app (`app_settings`), registro dei ritardi (`seller_compliance_events`),
-- fatture di Timeet (`platform_invoices`, solo predisposta: nessuno la usa), bucket privato `fiscal-docs`,
-- controllo notturno delle scadenze. Gli importi del documento sono quelli del venditore (prezzo + extra,
-- IVA compresa): la commissione di Timeet al cliente non ne fa parte.
-- Sicura da rieseguire.

-- ---------------------------------------------------------------------------------------------------------------
-- Tipi
-- ---------------------------------------------------------------------------------------------------------------
do $$ begin
  create type fiscal_doc_kind as enum ('documento', 'nota_credito');
exception when duplicate_object then null; end $$;
do $$ begin
  create type fiscal_doc_status as enum ('atteso', 'rilasciato', 'dichiarato', 'in_ritardo', 'annullato');
exception when duplicate_object then null; end $$;
do $$ begin
  create type fiscal_subject as enum ('booking', 'package', 'call', 'tip');
exception when duplicate_object then null; end $$;
do $$ begin
  create type compliance_event as enum ('ritardo', 'reclamo_confermato', 'blocco_nuove', 'sospensione', 'riabilitazione');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Impostazioni dell'app (si cambiano senza una nuova versione). Lettura per tutti, scrittura solo dal server.
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table app_settings enable row level security;
drop policy if exists app_settings_read on app_settings;
create policy app_settings_read on app_settings for select to anon, authenticated using (true);
insert into app_settings (key, value) values
  ('block_business_on_withholding', 'false'),   -- se vera: niente acquisto come azienda verso chi ha la ritenuta
  ('tips_disabled_on_withholding', 'true'),     -- niente mance quando scatterebbe la ritenuta
  ('compliance_late_threshold', '3'),           -- ritardi in 90 giorni che bloccano le nuove prenotazioni
  ('compliance_window_days', '90')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------------------------------------------
-- Dati fiscali congelati sul pagamento
-- ---------------------------------------------------------------------------------------------------------------
alter table payments
  add column if not exists doc_type seller_doc_type,                 -- documento che il venditore deve emettere
  add column if not exists vat_rate numeric(4, 2),                   -- aliquota usata nel prezzo (0 se non applica IVA)
  add column if not exists seller_withholding boolean,               -- venditore soggetto a ritenuta in quel momento
  add column if not exists withholding_cents integer not null default 0, -- ritenuta trattenuta dal cliente (solo cliente azienda)
  add column if not exists client_is_business boolean not null default false,
  add column if not exists client_billing_name text,
  add column if not exists client_vat_number text,
  add column if not exists client_vat_checked_at timestamptz,
  add column if not exists client_sdi_code text,
  add column if not exists client_wants_invoice boolean not null default false;

alter table payments drop constraint if exists payments_fiscal_values;
alter table payments add constraint payments_fiscal_values check (
  (vat_rate is null or vat_rate between 0 and 30)
  and withholding_cents >= 0
  and (not client_is_business or client_vat_checked_at is not null)
  and (withholding_cents = 0 or (client_is_business and seller_withholding))
);

-- Aliquota usata nel prezzo: solo il regime ordinario applica IVA (come `sellerVatRate` sul server e nell'app).
create or replace function seller_pricing_vat_rate(p_seller uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case when p.tax_regime = 'ordinario' and coalesce(p.vat_rate, 0) > 0 then p.vat_rate else 0 end
    from profiles p where p.id = p_seller;
$$;
revoke execute on function seller_pricing_vat_rate(uuid) from public, anon, authenticated;

create or replace function payments_freeze_fiscal() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  f record;
begin
  if new.doc_type is null then
    select * into f from seller_fiscal_profile(new.seller_id);
    if found then
      new.doc_type := f.doc_type;
      new.seller_withholding := f.withholding;
    end if;
  end if;
  -- chi vende con documento commerciale emette fattura se il cliente l'ha chiesta al pagamento
  if new.client_wants_invoice and new.doc_type = 'documento_commerciale' then new.doc_type := 'fattura'; end if;
  if new.vat_rate is null then new.vat_rate := coalesce(seller_pricing_vat_rate(new.seller_id), 0); end if;
  return new;
end $$;

drop trigger if exists payments_freeze_fiscal on payments;
create trigger payments_freeze_fiscal before insert on payments
  for each row execute function payments_freeze_fiscal();

-- ---------------------------------------------------------------------------------------------------------------
-- Documenti fiscali
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists fiscal_documents (
  id                  uuid primary key default gen_random_uuid(),
  kind                fiscal_doc_kind not null default 'documento',
  parent_id           uuid references fiscal_documents(id) on delete restrict,   -- per la nota di credito: il documento rettificato
  subject_type        fiscal_subject not null,
  subject_id          uuid not null,   -- booking: bookings.id · package: package_id · call: calls.id · tip: payments.id
  seller_id           uuid not null references profiles(id),
  client_id           uuid not null references profiles(id),
  doc_type            seller_doc_type not null,
  vat_rate            numeric(4, 2) not null default 0,
  withholding         boolean not null default false,   -- ritenuta applicata (cliente azienda e venditore soggetto)
  original_total_cents integer not null,                -- totale al momento della nascita, IVA compresa
  charged_cents       integer not null,                 -- quanto è stato incassato in tutto per questo soggetto (base dei rimborsi)
  taxable_cents       integer not null,
  vat_cents           integer not null,
  withholding_cents   integer not null default 0,
  total_cents         integer not null,                 -- IVA compresa, ritenuta non sottratta
  status              fiscal_doc_status not null default 'atteso',
  due_at              timestamptz not null,
  released_at         timestamptz,
  declared_at         timestamptz,
  file_path           text,                             -- nel bucket fiscal-docs: <id documento>/<uuid>.pdf
  number              text,                             -- solo per le ricevute preparate da Timeet
  reminded_3d_at      timestamptz,
  reminded_7d_at      timestamptz,
  created_at          timestamptz not null default now(),
  check (total_cents >= 0 and taxable_cents >= 0 and vat_cents >= 0 and withholding_cents >= 0 and taxable_cents + vat_cents = total_cents),
  check ((kind = 'nota_credito') = (parent_id is not null)),
  check (status <> 'rilasciato' or released_at is not null),
  check (status <> 'dichiarato' or declared_at is not null)
);
create unique index if not exists fiscal_documents_one_per_subject on fiscal_documents(subject_type, subject_id) where kind = 'documento';
create index if not exists fiscal_documents_seller on fiscal_documents(seller_id, status, due_at);
create index if not exists fiscal_documents_client on fiscal_documents(client_id, created_at desc);
create index if not exists fiscal_documents_parent on fiscal_documents(parent_id) where parent_id is not null;
create index if not exists fiscal_documents_open on fiscal_documents(due_at) where status = 'atteso';

alter table fiscal_documents enable row level security;
drop policy if exists fiscal_documents_read on fiscal_documents;
create policy fiscal_documents_read on fiscal_documents for select to authenticated
  using (auth.uid() in (seller_id, client_id));
-- nessuna policy di scrittura: scrive solo il server (trigger e funzioni con service role)

-- Imponibile da un totale IVA compresa, arrotondato a metà verso l'alto (stessa regola del motore dei prezzi).
create or replace function fiscal_taxable(p_total integer, p_rate numeric) returns integer
language sql immutable as $$
  select floor((2 * p_total * 100 + (100 + p_rate)) / (2 * (100 + p_rate)))::integer;
$$;

create or replace function fiscal_due_at(p_doc_type seller_doc_type, p_from timestamptz) returns timestamptz
language sql immutable as $$
  select p_from + case when p_doc_type = 'documento_commerciale' then interval '24 hours' else interval '12 days' end;
$$;

-- Crea il documento di un soggetto, se non esiste già. Gli importi arrivano dal chiamante, i dati fiscali dal pagamento.
create or replace function fiscal_doc_create(
  p_subject fiscal_subject, p_subject_id uuid, p_pay payments, p_total integer, p_charged integer, p_withholding integer
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_taxable integer;
begin
  if p_pay.doc_type is null or p_total is null or p_total <= 0 then return; end if;  -- venditore senza profilo fiscale o importo nullo
  v_taxable := fiscal_taxable(p_total, coalesce(p_pay.vat_rate, 0));
  insert into fiscal_documents (kind, subject_type, subject_id, seller_id, client_id, doc_type, vat_rate, withholding,
                                original_total_cents, charged_cents, taxable_cents, vat_cents, withholding_cents, total_cents, due_at)
  values ('documento', p_subject, p_subject_id, p_pay.seller_id, p_pay.payer_id, p_pay.doc_type, coalesce(p_pay.vat_rate, 0),
          coalesce(p_withholding, 0) > 0, p_total, greatest(p_charged, 1), v_taxable, p_total - v_taxable, coalesce(p_withholding, 0),
          p_total, fiscal_due_at(p_pay.doc_type, now()))
  on conflict (subject_type, subject_id) where kind = 'documento' do nothing;
end $$;
revoke execute on function fiscal_doc_create(fiscal_subject, uuid, payments, integer, integer, integer) from public, anon, authenticated;

-- Prenotazione, pacchetto e mancia: il documento nasce quando il pagamento risulta incassato.
-- Le chiamate hanno più pagamenti (uno per blocco): per loro vale la chiusura dei conti (trigger su calls, sotto).
create or replace function fiscal_doc_on_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_total integer;
begin
  if new.status <> 'captured' or old.status = 'captured' or new.call_id is not null then return new; end if;
  if new.booking_id is not null then
    select price_cents + extra_cents into v_total from bookings where id = new.booking_id;
    perform fiscal_doc_create('booking', new.booking_id, new, v_total, coalesce(nullif(new.captured_cents, 0), new.amount_cents), new.withholding_cents);
  elsif new.package_id is not null then
    select sum(price_cents + extra_cents)::integer into v_total from bookings where package_id = new.package_id;
    perform fiscal_doc_create('package', new.package_id, new, v_total, coalesce(nullif(new.captured_cents, 0), new.amount_cents), new.withholding_cents);
  elsif new.tip_booking_id is not null or new.tip_call_id is not null then
    v_total := coalesce(nullif(new.captured_cents, 0), new.amount_cents);
    perform fiscal_doc_create('tip', new.id, new, v_total, v_total, new.withholding_cents);
  end if;
  return new;
end $$;

drop trigger if exists fiscal_doc_on_payment on payments;
create trigger fiscal_doc_on_payment after update of status on payments
  for each row execute function fiscal_doc_on_payment();

-- Chiamata al minuto: il documento nasce quando i conti sono chiusi (settled_at), sui minuti effettivi.
-- I dati fiscali sono quelli del primo blocco, congelati all'avvio.
create or replace function fiscal_doc_on_call_settled() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_first payments;
  v_charged integer;
  v_withholding integer;
begin
  if new.settled_at is null or old.settled_at is not null or coalesce(new.amount_cents, 0) <= 0 then return new; end if;
  select * into v_first from payments where call_id = new.id order by call_block limit 1;
  if not found then return new; end if;
  select coalesce(sum(captured_cents), 0)::integer, coalesce(sum(withholding_cents), 0)::integer into v_charged, v_withholding
    from payments where call_id = new.id and status = 'captured';
  perform fiscal_doc_create('call', new.id, v_first, new.amount_cents, v_charged, v_withholding);
  return new;
end $$;

drop trigger if exists fiscal_doc_on_call_settled on calls;
create trigger fiscal_doc_on_call_settled after update of settled_at on calls
  for each row execute function fiscal_doc_on_call_settled();

-- Rimborsi: la parte che riguarda il venditore è la quota del rimborso sul totale incassato.
--  · documento non ancora rilasciato: rimborso totale → annullato; parziale → importi ricalcolati sulla parte trattenuta
--  · documento rilasciato o dichiarato: nasce una nota di credito per la quota rimborsata, 12 giorni dal rimborso
create or replace function fiscal_doc_on_refund() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_doc fiscal_documents;
  v_subject fiscal_subject;
  v_subject_id uuid;
  v_refunded_all integer;   -- rimborsato in tutto, su tutti i pagamenti del soggetto
  v_kept integer;           -- parte del documento che resta al venditore
  v_delta integer;          -- quota del documento rimborsata ora
  v_taxable integer;
begin
  if coalesce(new.refunded_cents, 0) <= coalesce(old.refunded_cents, 0) then return new; end if;
  if new.booking_id is not null then v_subject := 'booking'; v_subject_id := new.booking_id;
  elsif new.package_id is not null then v_subject := 'package'; v_subject_id := new.package_id;
  elsif new.call_id is not null then v_subject := 'call'; v_subject_id := new.call_id;
  else v_subject := 'tip'; v_subject_id := new.id;
  end if;

  select * into v_doc from fiscal_documents where subject_type = v_subject and subject_id = v_subject_id and kind = 'documento' for update;
  if not found then return new; end if;

  if v_subject = 'call' then
    select coalesce(sum(refunded_cents), 0)::integer into v_refunded_all from payments where call_id = new.call_id;
  else
    v_refunded_all := new.refunded_cents;
  end if;
  v_kept := greatest(v_doc.original_total_cents - round(least(v_refunded_all, v_doc.charged_cents)::numeric * v_doc.original_total_cents / v_doc.charged_cents)::integer, 0);

  if v_doc.status in ('atteso', 'in_ritardo') then
    if v_kept = 0 then
      update fiscal_documents set status = 'annullato' where id = v_doc.id;
    else
      v_taxable := fiscal_taxable(v_kept, v_doc.vat_rate);
      update fiscal_documents set total_cents = v_kept, taxable_cents = v_taxable, vat_cents = v_kept - v_taxable where id = v_doc.id;
    end if;
  elsif v_doc.status in ('rilasciato', 'dichiarato') then
    -- quanto è già stato rettificato con note precedenti
    select v_doc.total_cents - coalesce(sum(total_cents), 0)::integer - v_kept into v_delta
      from fiscal_documents where parent_id = v_doc.id and status <> 'annullato';
    if v_delta > 0 then
      v_taxable := fiscal_taxable(v_delta, v_doc.vat_rate);
      insert into fiscal_documents (kind, parent_id, subject_type, subject_id, seller_id, client_id, doc_type, vat_rate, withholding,
                                    original_total_cents, charged_cents, taxable_cents, vat_cents, withholding_cents, total_cents, due_at)
      values ('nota_credito', v_doc.id, v_doc.subject_type, v_doc.subject_id, v_doc.seller_id, v_doc.client_id, v_doc.doc_type,
              v_doc.vat_rate, false, v_delta, v_doc.charged_cents, v_taxable, v_delta - v_taxable, 0, v_delta, now() + interval '12 days');
    end if;
  end if;
  return new;
end $$;

drop trigger if exists fiscal_doc_on_refund on payments;
create trigger fiscal_doc_on_refund after update of refunded_cents on payments
  for each row execute function fiscal_doc_on_refund();

-- ---------------------------------------------------------------------------------------------------------------
-- Ritardi e conseguenze
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists seller_compliance_events (
  id          uuid primary key default gen_random_uuid(),
  seller_id   uuid not null references profiles(id),
  document_id uuid references fiscal_documents(id),
  kind        compliance_event not null,
  note        text,
  admin_id    uuid references profiles(id),
  created_at  timestamptz not null default now()
);
create index if not exists seller_compliance_events_seller on seller_compliance_events(seller_id, created_at desc);
create unique index if not exists seller_compliance_events_one_late on seller_compliance_events(document_id) where kind = 'ritardo';
alter table seller_compliance_events enable row level security;
drop policy if exists seller_compliance_events_read on seller_compliance_events;
create policy seller_compliance_events_read on seller_compliance_events for select to authenticated using (seller_id = auth.uid());

-- Controllo notturno: i documenti scaduti passano «in ritardo» e lasciano un evento; oltre la soglia nella finestra
-- (impostazioni) si bloccano le nuove prenotazioni del venditore. Le sessioni già vendute restano valide.
-- Sblocco e sospensione dell'account si fanno a mano dal pannello di amministrazione.
create or replace function sweep_fiscal_docs() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_late integer;
  v_threshold integer := coalesce((select (value #>> '{}')::integer from app_settings where key = 'compliance_late_threshold'), 3);
  v_window interval := make_interval(days => coalesce((select (value #>> '{}')::integer from app_settings where key = 'compliance_window_days'), 90));
begin
  with late as (
    update fiscal_documents set status = 'in_ritardo'
     where status = 'atteso' and due_at < now()
    returning id, seller_id
  )
  insert into seller_compliance_events (seller_id, document_id, kind)
  select seller_id, id, 'ritardo' from late
  on conflict do nothing;
  get diagnostics v_late = row_count;

  with over as (
    select e.seller_id
      from seller_compliance_events e
      join profiles p on p.id = e.seller_id
     where e.kind = 'ritardo' and e.created_at > now() - v_window and p.selling_blocked_at is null
       -- contano solo i ritardi dopo l'ultima riabilitazione
       and e.created_at > coalesce((select max(r.created_at) from seller_compliance_events r where r.seller_id = e.seller_id and r.kind = 'riabilitazione'), '-infinity')
     group by e.seller_id
    having count(*) >= v_threshold
  ), blocked as (
    update profiles p set selling_blocked_at = now(), selling_blocked_reason = 'documenti_in_ritardo'
      from over where p.id = over.seller_id
    returning p.id
  )
  insert into seller_compliance_events (seller_id, kind) select id, 'blocco_nuove' from blocked;
  return v_late;
end $$;
revoke execute on function sweep_fiscal_docs() from public, anon, authenticated;

-- notturno (02:41 UTC); con lo stesso nome il lavoro si aggiorna, non si duplica
select cron.schedule('sweep-fiscal-docs', '41 2 * * *', $$select public.sweep_fiscal_docs()$$);

-- ---------------------------------------------------------------------------------------------------------------
-- Contatore dei 5.000 € per chi vende come privato: documenti dell'anno (pagamento) meno le note di credito.
-- Ognuno legge solo il proprio.
-- ---------------------------------------------------------------------------------------------------------------
create or replace function seller_occasional_year_total(p_seller uuid, p_year integer) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when kind = 'documento' then total_cents else -total_cents end), 0)::integer
    from fiscal_documents
   where seller_id = p_seller and status <> 'annullato'
     and created_at >= make_timestamptz(p_year, 1, 1, 0, 0, 0, 'Europe/Rome')
     and created_at <  make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'Europe/Rome')
     and (auth.uid() is null or p_seller = auth.uid());   -- il server (nessuna sessione) legge tutti, gli altri solo sé stessi
$$;
revoke execute on function seller_occasional_year_total(uuid, integer) from public, anon;
grant execute on function seller_occasional_year_total(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Fatture di Timeet (Atlantis) per le commissioni: solo predisposte. Nessun job le usa finché non si sceglie il fornitore.
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists platform_invoices (
  id            uuid primary key default gen_random_uuid(),
  subject       text not null check (subject in ('seller_monthly', 'client_fee')),
  seller_id     uuid references profiles(id),
  payment_id    uuid references payments(id),
  period_start  date,
  period_end    date,
  taxable_cents integer not null default 0,
  vat_cents     integer not null default 0,
  total_cents   integer not null default 0,
  status        text not null default 'da_emettere' check (status in ('da_emettere', 'emessa', 'errore')),
  external_id   text,
  last_error    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table platform_invoices enable row level security;   -- nessuna policy: solo il server

-- ---------------------------------------------------------------------------------------------------------------
-- Bucket privato dei documenti: <id documento>/<uuid>.pdf, solo PDF, massimo 10 MB.
-- Leggono il venditore e il cliente del documento; carica solo il server (funzione `fiscal-doc`).
-- ---------------------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fiscal-docs', 'fiscal-docs', false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/pdf'];

drop policy if exists fiscal_docs_read on storage.objects;
create policy fiscal_docs_read on storage.objects for select to authenticated
  using (
    bucket_id = 'fiscal-docs'
    and exists (
      select 1 from public.fiscal_documents d
       where d.id::text = (storage.foldername(name))[1] and auth.uid() in (d.seller_id, d.client_id)
    )
  );
