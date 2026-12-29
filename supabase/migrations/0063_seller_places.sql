-- =====================================================================
-- 0063 — Luoghi di ricevimento e aree a domicilio del venditore (più di uno)
-- seller_places    i luoghi dove il venditore riceve: nome, indirizzo, costo dello spazio (facoltativo). Pubblici solo nome, via, città,
--                  costo e una posizione sfocata per la mappa (map_lat/map_lng, entro ~200 m): l'indirizzo completo lo legge solo il
--                  proprietario (my_seller_places) e, dopo la prenotazione, chi ha prenotato (bookings.place_info).
-- seller_areas     le città dove il venditore va a domicilio: centro, raggio, costo della trasferta.
-- services.place_id / area_id    il luogo e l'area di ogni servizio (il costo viene da lì, non più dal servizio o dal profilo).
-- bookings.place_info            copia di nome, indirizzo e costi al momento della prenotazione (non cambia se il luogo viene modificato).
-- I dati di 0058 (luogo e area del profilo) e i costi dei servizi (0054) diventano i primi luoghi e le prime aree; i servizi si collegano da soli.
-- =====================================================================

create table if not exists public.seller_places (
  id          uuid primary key default gen_random_uuid(),
  seller_id   uuid not null references public.profiles(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  street      text not null check (char_length(btrim(street)) between 1 and 80),
  number      text check (number is null or char_length(number) <= 10),
  postal_code text check (postal_code is null or postal_code ~ '^\d{5}$'),
  city        text not null check (char_length(btrim(city)) between 1 and 60),
  province    text check (province is null or province ~ '^[A-Z]{2}$'),
  lat         double precision,
  lng         double precision,
  map_lat     double precision,
  map_lng     double precision,
  fee_cents   integer not null default 0 check (fee_cents between 0 and 1000000),
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists seller_places_seller on public.seller_places(seller_id, position, created_at);

create table if not exists public.seller_areas (
  id          uuid primary key default gen_random_uuid(),
  seller_id   uuid not null references public.profiles(id) on delete cascade,
  city        text not null check (char_length(btrim(city)) between 1 and 60),
  province    text check (province is null or province ~ '^[A-Z]{2}$'),
  lat         double precision not null,
  lng         double precision not null,
  radius_km   smallint not null check (radius_km between 1 and 100),
  fee_cents   integer not null default 0 check (fee_cents between 0 and 1000000),
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists seller_areas_seller on public.seller_areas(seller_id, position, created_at);

alter table public.services
  add column if not exists place_id uuid references public.seller_places(id) on delete set null,
  add column if not exists area_id uuid references public.seller_areas(id) on delete set null;
alter table public.bookings add column if not exists place_info jsonb;

-- posizione per la mappa: sfocata in modo stabile (dipende dall'id), con scarto massimo ~210 m; il cerchio mostrato è di 300 m
create or replace function public.seller_places_blur() returns trigger language plpgsql as $$
declare h bigint;
begin
  new.updated_at := now();
  if new.lat is null or new.lng is null then
    new.map_lat := null; new.map_lng := null;
  else
    h := abs(hashtextextended(new.id::text, 0));
    new.map_lat := new.lat + (((h % 2001) - 1000) / 1000.0) * 0.0014;
    new.map_lng := new.lng + (((((h / 2001) % 2001)) - 1000) / 1000.0) * 0.0019;
  end if;
  return new;
end $$;
drop trigger if exists seller_places_blur on public.seller_places;
create trigger seller_places_blur before insert or update on public.seller_places for each row execute function public.seller_places_blur();

-- ---------- sicurezza ----------
alter table public.seller_places enable row level security;
alter table public.seller_areas enable row level security;
drop policy if exists seller_places_read on public.seller_places;
create policy seller_places_read on public.seller_places for select to anon, authenticated using (true);
drop policy if exists seller_areas_read on public.seller_areas;
create policy seller_areas_read on public.seller_areas for select to anon, authenticated using (true);
drop policy if exists seller_areas_write on public.seller_areas;
create policy seller_areas_write on public.seller_areas for all to authenticated using (seller_id = auth.uid()) with check (seller_id = auth.uid());

revoke all on public.seller_places from anon, authenticated;
revoke all on public.seller_areas from anon, authenticated;
-- luoghi: lettura pubblica solo delle colonne non sensibili; si scrive e si legge per intero dalle funzioni qui sotto
grant select (id, seller_id, name, street, city, province, map_lat, map_lng, fee_cents, position) on public.seller_places to anon, authenticated;
grant select on public.seller_areas to anon, authenticated;
grant insert, update, delete on public.seller_areas to authenticated;

create or replace function public.my_seller_places() returns setof public.seller_places
language sql stable security definer set search_path = public as $$
  select * from seller_places where seller_id = auth.uid() order by position, created_at
$$;

create or replace function public.save_seller_place(
  p_id uuid, p_name text, p_street text, p_number text, p_postal_code text, p_city text, p_province text,
  p_lat double precision, p_lng double precision, p_fee_cents integer
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_id is null then
    if (select count(*) from seller_places where seller_id = auth.uid()) >= 10 then raise exception 'too_many_places'; end if;
    insert into seller_places (seller_id, name, street, number, postal_code, city, province, lat, lng, fee_cents, position)
    values (auth.uid(), btrim(p_name), btrim(p_street), nullif(btrim(p_number), ''), nullif(btrim(p_postal_code), ''), btrim(p_city), nullif(upper(btrim(p_province)), ''),
            p_lat, p_lng, coalesce(p_fee_cents, 0), coalesce((select max(position) + 1 from seller_places where seller_id = auth.uid()), 0))
    returning id into v_id;
  else
    update seller_places set name = btrim(p_name), street = btrim(p_street), number = nullif(btrim(p_number), ''), postal_code = nullif(btrim(p_postal_code), ''),
           city = btrim(p_city), province = nullif(upper(btrim(p_province)), ''), lat = p_lat, lng = p_lng, fee_cents = coalesce(p_fee_cents, 0)
     where id = p_id and seller_id = auth.uid() returning id into v_id;
    if v_id is null then raise exception 'not_found'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.delete_seller_place(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from services where place_id = p_id and seller_id = auth.uid() and deleted_at is null) then raise exception 'place_in_use'; end if;
  delete from seller_places where id = p_id and seller_id = auth.uid();
end $$;

-- un'area usata da un servizio attivo non si cancella
create or replace function public.seller_areas_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from services where area_id = old.id and deleted_at is null) then raise exception 'area_in_use'; end if;
  return old;
end $$;
drop trigger if exists seller_areas_guard on public.seller_areas;
create trigger seller_areas_guard before delete on public.seller_areas for each row execute function public.seller_areas_guard();

revoke execute on function public.my_seller_places(), public.delete_seller_place(uuid), public.save_seller_place(uuid, text, text, text, text, text, text, double precision, double precision, integer) from public, anon;
grant execute on function public.my_seller_places(), public.delete_seller_place(uuid), public.save_seller_place(uuid, text, text, text, text, text, text, double precision, double precision, integer) to authenticated;

-- ---------- dati esistenti ----------
-- 1. luoghi: quello del profilo, più uno per ogni costo diverso scelto da un servizio (nome con il costo)
do $$
declare r record; f record; v_name text; v_id uuid;
begin
  for r in select id, coalesce(nullif(btrim(place_type), ''), 'Il mio luogo') as name, coalesce(place_street, place_address) as street, place_number, place_postal_code, place_city, place_province, coalesce(space_fee_cents, 0) as fee
             from profiles where receives_at_place and coalesce(place_street, place_address, '') <> '' loop
    insert into seller_places (seller_id, name, street, number, postal_code, city, province, fee_cents, position)
    values (r.id, left(r.name, 60), left(r.street, 80), nullif(left(r.place_number, 10), ''),
            case when r.place_postal_code ~ '^\d{5}$' then r.place_postal_code end, left(coalesce(nullif(r.place_city, ''), 'Città'), 60),
            case when r.place_province ~ '^[A-Z]{2}$' then r.place_province end, r.fee, 0)
    returning id into v_id;
    update services set place_id = v_id where seller_id = r.id and 'sede' = any(places::text[]) and coalesce(space_fee_cents, r.fee) = r.fee;
    for f in select distinct space_fee_cents as fee from services where seller_id = r.id and 'sede' = any(places::text[]) and space_fee_cents is not null and space_fee_cents <> r.fee loop
      v_name := left(r.name, 45) || ' (' || replace(to_char(f.fee / 100.0, 'FM999990.00'), '.', ',') || ' €)';
      insert into seller_places (seller_id, name, street, number, postal_code, city, province, fee_cents, position)
      select seller_id, v_name, street, number, postal_code, city, province, f.fee, 1 from seller_places where id = v_id returning id into v_id;
      update services set place_id = v_id where seller_id = r.id and 'sede' = any(places::text[]) and space_fee_cents = f.fee;
    end loop;
  end loop;
end $$;

-- 2. aree a domicilio: la città del profilo, più una per ogni trasferta diversa scelta da un servizio
do $$
declare r record; f record; v_id uuid;
begin
  for r in select id, service_city, service_province, service_lat, service_lng, service_radius_km, coalesce(travel_fee_cents, 0) as fee
             from profiles where does_home_visits and service_lat is not null and service_lng is not null and service_radius_km is not null and coalesce(service_city, '') <> '' loop
    insert into seller_areas (seller_id, city, province, lat, lng, radius_km, fee_cents, position)
    values (r.id, left(r.service_city, 60), case when r.service_province ~ '^[A-Z]{2}$' then r.service_province end, r.service_lat, r.service_lng, r.service_radius_km, r.fee, 0)
    returning id into v_id;
    update services set area_id = v_id where seller_id = r.id and 'domicilio' = any(places::text[]) and coalesce(travel_fee_cents, r.fee) = r.fee;
    for f in select distinct travel_fee_cents as fee from services where seller_id = r.id and 'domicilio' = any(places::text[]) and travel_fee_cents is not null and travel_fee_cents <> r.fee loop
      insert into seller_areas (seller_id, city, province, lat, lng, radius_km, fee_cents, position)
      select seller_id, city, province, lat, lng, radius_km, f.fee, 1 from seller_areas where id = v_id returning id into v_id;
      update services set area_id = v_id where seller_id = r.id and 'domicilio' = any(places::text[]) and travel_fee_cents = f.fee;
    end loop;
  end loop;
end $$;

-- i costi ora stanno nei luoghi e nelle aree
update services set space_fee_cents = null, travel_fee_cents = null where space_fee_cents is not null or travel_fee_cents is not null;

-- l'indirizzo completo del vecchio luogo non è più pubblico (resta solo nei luoghi, visibile al proprietario)
revoke select (place_address, place_street, place_number, place_postal_code) on public.profiles from anon, authenticated;
