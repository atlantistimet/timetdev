-- 0052 — Regime fiscale di chi compra come società.
--
-- Chi è in regime forfettario non è sostituto d'imposta: paga il prezzo pieno anche se il venditore subisce ritenuta.
-- Il cliente lo dichiara con i dati per la fattura; sul pagamento resta congelato come gli altri. Sicura da rieseguire.

alter table client_billing_profiles
  add column if not exists tax_regime text check (tax_regime in ('ordinario', 'forfettario')); -- solo società

alter table payments
  add column if not exists client_tax_regime text;
