-- =====================================================================
-- 0058 — Luogo del venditore e area a domicilio
-- profiles.receives_at_place / does_home_visits   le due risposte «Sì/No»: se No, quel luogo non si può scegliere nei servizi
-- profiles.place_street…place_province            indirizzo del luogo in campi separati (place_address resta il testo composto)
-- profiles.service_city/province/lat/lng          comune di riferimento dell'area a domicilio (centro dell'area)
-- profiles.service_radius_km                      raggio massimo dal centro del comune, in linea d'aria
-- bookings.client_distance_km                     distanza verificata dal server per le prenotazioni a domicilio
-- geocode_cache                                   risultati di OpenStreetMap già cercati (solo server): rispetta i limiti d'uso di Nominatim
-- =====================================================================
alter table public.profiles
  add column if not exists receives_at_place boolean not null default false,
  add column if not exists does_home_visits boolean not null default false,
  add column if not exists place_street text,
  add column if not exists place_number text,
  add column if not exists place_postal_code text,
  add column if not exists place_city text,
  add column if not exists place_province text,
  add column if not exists service_city text,
  add column if not exists service_province text,
  add column if not exists service_lat double precision,
  add column if not exists service_lng double precision,
  add column if not exists service_radius_km smallint check (service_radius_km is null or service_radius_km between 1 and 100);

-- profili esistenti: chi aveva un indirizzo del luogo o un costo/zona a domicilio risulta già «Sì»
update public.profiles
set receives_at_place = (coalesce(place_address, '') <> ''),
    does_home_visits = (coalesce(travel_fee_cents, 0) > 0 or coalesce(service_area, '') <> ''),
    place_street = nullif(place_address, '')
where receives_at_place = false and does_home_visits = false;

grant select (receives_at_place, does_home_visits, place_street, place_number, place_postal_code, place_city, place_province,
              service_city, service_province, service_lat, service_lng, service_radius_km)
  on public.profiles to anon, authenticated;

alter table public.bookings add column if not exists client_distance_km numeric(6, 1);

create table if not exists public.geocode_cache (
  key text primary key,
  lat double precision,
  lng double precision,
  precision text check (precision in ('house', 'street')),
  created_at timestamptz not null default now()
);
-- solo il server (service role) la legge e la scrive: nessuna policy
alter table public.geocode_cache enable row level security;
