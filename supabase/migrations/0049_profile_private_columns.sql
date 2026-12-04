-- 0049 — Le colonne private di profiles non si leggono più dalla tabella (seconda metà, dopo la 0048 e l'app che la usa).
-- Prima chiunque, anche senza account, poteva leggere tutte le colonne (profiles_read è «true»), comprese scelte fiscali,
-- blocco delle vendite, conferma dei 18 anni e «Cosa offri e a chi?». Ora anon e authenticated leggono solo le colonne
-- pubbliche elencate qui; le proprie colonne private si leggono con my_profile_private() (0048).
-- Scrivere non cambia: le policy di aggiornamento e i trigger di protezione restano come sono.
-- Le funzioni del server (service role) e le funzioni security definer leggono tutto come prima.
-- ATTENZIONE per il futuro: una colonna nuova di profiles è privata finché non la si aggiunge a questa lista con
-- `grant select (colonna) on profiles to anon, authenticated;`.
-- Sicura da rieseguire.

revoke select on profiles from anon, authenticated;
grant select (
  id, handle, full_name, avatar_path, role_title, city, bio, bio_lang, is_seller, is_pro, is_verified,
  place_type, place_address, service_area, travel_fee_cents, available_until, link,
  created_at, updated_at, deleted_at
) on profiles to anon, authenticated;
