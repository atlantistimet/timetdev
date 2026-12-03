-- 0041 — Profilo fiscale del venditore: come vende, regime, aliquota IVA e dati anagrafici e fiscali.
-- Serve a tre cose: il riquadro prezzo (aliquota vera), la precompilazione dell'account Stripe e i dati DAC7.
-- Questa migrazione copre solo il profilo. I documenti fiscali delle transazioni (ricevute, fatture, note di credito)
-- e i campi fiscali congelati su prenotazioni, chiamate e mance arrivano in una migrazione successiva, insieme al
-- collegamento del motore dei prezzi ai pagamenti.
-- L'IBAN non si raccoglie mai qui: lo inserisce il venditore su Stripe.
-- Sicura da rieseguire.

-- ---------------------------------------------------------------------------------------------------------------
-- Tipi
-- ---------------------------------------------------------------------------------------------------------------
do $$ begin
  create type seller_subject as enum ('privato_occasionale', 'professionista', 'impresa_individuale', 'societa', 'associazione');
exception when duplicate_object then null; end $$;

-- 'regime_398' = regime forfettario delle associazioni (L. 398/1991): Timeet registra solo quello che l'ente dichiara.
do $$ begin
  create type tax_regime as enum ('nessuno', 'forfettario', 'ordinario', 'vantaggio', 'regime_398');
exception when duplicate_object then null; end $$;

do $$ begin
  create type entity_kind as enum ('asd_ssd', 'ets', 'culturale', 'altro');
exception when duplicate_object then null; end $$;

do $$ begin
  create type seller_doc_type as enum ('fattura', 'fattura_extra_sdi', 'documento_commerciale', 'ricevuta_occasionale');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- profiles: quello che il venditore dichiara (le scelte di prezzo devono essere leggibili da chi vede il servizio)
-- ---------------------------------------------------------------------------------------------------------------
alter table profiles
  add column if not exists seller_subject seller_subject,
  add column if not exists tax_regime tax_regime,
  add column if not exists vat_rate numeric(4, 2),
  add column if not exists vat_nature text,
  add column if not exists sanitary_to_individuals boolean not null default false,
  add column if not exists entity_kind entity_kind,
  add column if not exists fiscal_updated_at timestamptz,
  add column if not exists selling_blocked_at timestamptz,
  add column if not exists selling_blocked_reason text;

-- combinazioni ammesse (le righe senza profilo fiscale restano valide)
alter table profiles drop constraint if exists profiles_fiscal_combo;
alter table profiles add constraint profiles_fiscal_combo check (
  seller_subject is null
  or (
    tax_regime is not null
    -- il privato occasionale non ha regime; la società è sempre ordinaria
    and (seller_subject <> 'privato_occasionale' or tax_regime = 'nessuno')
    and (seller_subject =  'privato_occasionale' or tax_regime <> 'nessuno')
    and (seller_subject <> 'societa' or tax_regime = 'ordinario')
    -- il regime 398 è solo delle associazioni
    and (tax_regime <> 'regime_398' or seller_subject = 'associazione')
    -- aliquota solo per l'ordinario, tra quelle ammesse; con lo 0 serve la natura dell'esenzione
    and (case when tax_regime = 'ordinario' then vat_rate in (22, 10, 5, 4, 0) else vat_rate is null end)
    and (coalesce(vat_rate, 1) <> 0 or nullif(btrim(vat_nature), '') is not null)
    -- prestazioni sanitarie solo per i professionisti; tipo di ente solo per le associazioni
    and (not sanitary_to_individuals or seller_subject = 'professionista')
    and ((seller_subject = 'associazione') = (entity_kind is not null))
  )
);

-- campi gestiti dal server: oltre a is_pro, is_verified e is_admin, anche il blocco delle vendite
create or replace function protect_profile_fields() returns trigger language plpgsql as $$
begin
  if current_user not in ('service_role', 'postgres', 'supabase_admin') then  -- solo il server può cambiarli
    new.is_pro := old.is_pro; new.is_verified := old.is_verified; new.is_admin := old.is_admin;
    new.selling_blocked_at := old.selling_blocked_at; new.selling_blocked_reason := old.selling_blocked_reason;
  end if;
  if (new.seller_subject, new.tax_regime, new.vat_rate, new.vat_nature, new.sanitary_to_individuals, new.entity_kind)
     is distinct from (old.seller_subject, old.tax_regime, old.vat_rate, old.vat_nature, old.sanitary_to_individuals, old.entity_kind) then
    new.fiscal_updated_at := now();
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- seller_tax_info: dati privati (letti e scritti solo dal venditore e dal server, policy tax_own della 0001)
-- ---------------------------------------------------------------------------------------------------------------
alter table seller_tax_info
  add column if not exists first_name text,
  add column if not exists last_name text,
  add column if not exists birth_date date,
  add column if not exists phone text,
  add column if not exists address_line1 text,
  add column if not exists address_city text,
  add column if not exists address_postal_code text,
  add column if not exists address_province text,
  -- società e associazioni
  add column if not exists legal_name text,
  add column if not exists registry_number text,
  add column if not exists entity_tax_code text,
  -- chi ha la partita IVA: dove ricevere le fatture di Timeet
  add column if not exists sdi_code text,
  add column if not exists pec text,
  -- società e associazioni: legale rappresentante (lo chiede anche Stripe)
  add column if not exists rep_first_name text,
  add column if not exists rep_last_name text,
  add column if not exists rep_tax_code text,
  add column if not exists rep_birth_date date,
  -- associazioni: quando l'ente ha dichiarato di vendere a terzi e di rispondere del trattamento fiscale
  add column if not exists third_party_declared_at timestamptz;

alter table seller_tax_info drop constraint if exists seller_tax_info_formats;
alter table seller_tax_info add constraint seller_tax_info_formats check (
  (tax_code is null or tax_code ~ '^[A-Z0-9]{11,16}$')
  and (vat_number is null or vat_number ~ '^[0-9]{11}$')
  and (entity_tax_code is null or entity_tax_code ~ '^[A-Z0-9]{11,16}$')
  and (rep_tax_code is null or rep_tax_code ~ '^[A-Z0-9]{16}$')
  and (sdi_code is null or sdi_code ~ '^[A-Z0-9]{6,7}$')
  and (pec is null or pec ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
  and (address_postal_code is null or address_postal_code ~ '^[0-9]{5}$')
  and (address_province is null or address_province ~ '^[A-Z]{2}$')
  and (birth_date is null or birth_date <= current_date - interval '18 years')
  and (rep_birth_date is null or rep_birth_date <= current_date - interval '18 years')
);

-- ---------------------------------------------------------------------------------------------------------------
-- Profilo completo? Lo usano la pubblicazione dei servizi e la creazione dell'account Stripe.
-- ---------------------------------------------------------------------------------------------------------------
create or replace function seller_fiscal_complete(p_seller uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.seller_subject is not null
      and t.phone is not null
      and t.address_line1 is not null and t.address_city is not null
      and t.address_postal_code is not null and t.address_province is not null
      -- persona: nome, cognome, data di nascita e codice fiscale
      and (p.seller_subject in ('societa', 'associazione')
           or (t.first_name is not null and t.last_name is not null and t.birth_date is not null and t.tax_code is not null))
      -- società e associazioni: denominazione, codice fiscale dell'ente e legale rappresentante
      and (p.seller_subject not in ('societa', 'associazione')
           or (t.legal_name is not null and t.entity_tax_code is not null and t.rep_first_name is not null
               and t.rep_last_name is not null and t.rep_tax_code is not null and t.rep_birth_date is not null))
      -- associazioni: dichiarazione esplicita
      and (p.seller_subject <> 'associazione' or t.third_party_declared_at is not null)
      -- partita IVA per tutti tranne i privati occasionali (le associazioni senza attività commerciale possono non averla)
      and (p.seller_subject in ('privato_occasionale', 'associazione') or t.vat_number is not null)
      -- con partita IVA: codice univoco o PEC
      and (t.vat_number is null or t.sdi_code is not null or t.pec is not null)
    from profiles p left join seller_tax_info t on t.seller_id = p.id
    where p.id = p_seller
  ), false);
$$;
revoke execute on function seller_fiscal_complete(uuid) from public, anon;
grant execute on function seller_fiscal_complete(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Derivati: documento, aliquota, ritenuta. Solo server.
-- Associazioni: proposta da validare con il commercialista (fattura se l'ente ha partita IVA, nessuna ritenuta).
-- ---------------------------------------------------------------------------------------------------------------
create or replace function seller_fiscal_profile(p_seller uuid)
returns table (doc_type seller_doc_type, vat_rate numeric, withholding boolean)
language sql stable security definer set search_path = public as $$
  select
    case
      when p.seller_subject = 'privato_occasionale' then 'ricevuta_occasionale'::seller_doc_type
      when p.seller_subject = 'impresa_individuale' then 'documento_commerciale'::seller_doc_type
      when p.seller_subject = 'professionista' and p.sanitary_to_individuals then 'fattura_extra_sdi'::seller_doc_type
      else 'fattura'::seller_doc_type
    end,
    p.vat_rate,
    (p.seller_subject = 'privato_occasionale') or (p.seller_subject = 'professionista' and p.tax_regime = 'ordinario')
  from profiles p
  where p.id = p_seller and p.seller_subject is not null;
$$;
revoke execute on function seller_fiscal_profile(uuid) from public, anon, authenticated;
grant execute on function seller_fiscal_profile(uuid) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Nessun servizio si pubblica senza profilo fiscale completo. Vale per le nuove pubblicazioni:
-- i servizi già attivi restano attivi finché il venditore non li spegne.
-- ---------------------------------------------------------------------------------------------------------------
create or replace function services_require_fiscal() returns trigger language plpgsql as $$
begin
  if current_user in ('service_role', 'postgres', 'supabase_admin') then return new; end if;
  if new.active and (tg_op = 'INSERT' or not old.active) and not seller_fiscal_complete(new.seller_id) then
    raise exception 'fiscal_profile_required' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists services_require_fiscal on services;
create trigger services_require_fiscal before insert or update of active on services
  for each row execute function services_require_fiscal();
