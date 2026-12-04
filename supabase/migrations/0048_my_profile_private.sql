-- 0048 — I dati privati del proprio profilo si leggono con una funzione, non più dalla tabella.
-- Prima metà di un cambio in due tempi (la seconda è la 0049): qui solo la funzione, che non toglie nulla.
-- Ordine: applicare la 0048, pubblicare l'app che usa my_profile_private(), poi applicare la 0049, che toglie a tutti
-- la lettura diretta delle colonne private di profiles.
-- Colonne private: lingua, conferma dei 18 anni, amministratore, scelte fiscali, blocco delle vendite, «Cosa offri e a chi?».
-- Ognuno legge solo le proprie (auth.uid()); senza sessione la funzione non restituisce nulla.
-- Sicura da rieseguire.

create or replace function my_profile_private()
returns table (
  preferred_lang text,
  adult_confirmed_at timestamptz,
  is_admin boolean,
  seller_subject text,
  tax_regime text,
  vat_rate numeric,
  vat_nature text,
  sanitary_to_individuals boolean,
  entity_kind text,
  fiscal_updated_at timestamptz,
  selling_blocked_at timestamptz,
  selling_blocked_reason text,
  seller_offer text,
  seller_offer_updated_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select p.preferred_lang::text, p.adult_confirmed_at, p.is_admin, p.seller_subject::text, p.tax_regime::text, p.vat_rate::numeric,
         p.vat_nature::text, p.sanitary_to_individuals, p.entity_kind::text, p.fiscal_updated_at, p.selling_blocked_at,
         p.selling_blocked_reason::text, p.seller_offer, p.seller_offer_updated_at
    from profiles p
   where p.id = auth.uid();
$$;

revoke all on function my_profile_private() from public, anon;
grant execute on function my_profile_private() to authenticated;
