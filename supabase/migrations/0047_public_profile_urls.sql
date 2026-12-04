-- 0047 — Profili su timeet.world/<handle> e profilo pubblico visibile anche senza account.
-- 1) Nomi riservati: i nomi utente stanno subito dopo il dominio, quindi non possono coincidere con una pagina del sito
--    (team, login, seller…). La stessa lista è nell'app, in src/lib/handles.ts: se ne aggiungi una, aggiungila in entrambi.
--    make_handle (0033) salta i nomi riservati quando crea il nome automatico.
-- 2) Chi non ha l'account (ruolo anon) può leggere i servizi del profilo: la policy services_read della lettura chiama
--    has_booking_for_service, che anon non poteva eseguire. Senza account la funzione risponde sempre falso (auth.uid() è null).
--    Anche i numeri del profilo (seller_stats) e le medie dei servizi (service_ratings) diventano leggibili: sono
--    gli stessi numeri già mostrati sul profilo pubblico.
-- Sicura da rieseguire.

create or replace function handle_reserved(p_handle text) returns boolean language sql immutable as $$
  select lower(btrim(coalesce(p_handle, ''))) = any (array[
    'team', 'teams', 'org', 'orgs', 'company', 'u', 's', 'o', 'p', 'api', 'app', 'admin', 'help', 'support',
    'login', 'logout', 'signin', 'signup', 'register', 'welcome', 'adult', 'legal', 'privacy', 'terms', 'about',
    'checkin', 'service', 'services', 'offer', 'offers', 'post', 'posts', 'slot', 'slots', 'call', 'chat', 'session',
    'seller', 'profile', 'messages', 'bookings', 'book', 'earnings', 'availability', 'blocked', 'connections',
    'notifications', 'policies', 'settings', 'explore', 'search', 'home', 'index', 'stripe', 'onboarding',
    'timeet', 'www', 'mail', 'assets', '_expo', 'favicon.ico', 'robots.txt', 'sitemap.xml', 'user', 'users'
  ]);
$$;

alter table profiles drop constraint if exists profiles_handle_not_reserved;
alter table profiles add constraint profiles_handle_not_reserved check (handle is null or not handle_reserved(handle));

-- come la 0033, ma un nome riservato riceve subito le tre cifre
create or replace function make_handle(p_full_name text) returns text language plpgsql as $$
declare
  clean text;
  parts text[];
  base text;
  candidate text;
  tries int := 0;
begin
  clean := regexp_replace(
    translate(lower(coalesce(p_full_name, '')), 'àáâäãåèéêëìíîïòóôöõùúûüçñßøæœ', 'aaaaaaeeeeiiiiooooouuuucnsoaoe'),
    '[^a-z0-9]+', ' ', 'g');
  clean := btrim(clean);
  parts := string_to_array(clean, ' ');
  if clean = '' or array_length(parts, 1) is null then
    base := 'utente';
  elsif array_length(parts, 1) = 1 then
    base := parts[1];
  else
    base := parts[1] || '.' || parts[array_length(parts, 1)];
  end if;
  base := left(base, 26);
  if length(base) < 3 then base := base || 'xx'; end if;
  candidate := base;
  while handle_reserved(candidate) or exists (select 1 from profiles where handle = candidate) loop
    tries := tries + 1;
    candidate := base || lpad((floor(random() * 1000))::int::text, 3, '0');
    exit when tries > 50;
  end loop;
  return candidate;
end $$;

grant execute on function has_booking_for_service(uuid) to anon;
grant execute on function seller_stats(uuid[]) to anon;
grant execute on function service_ratings(uuid[]) to anon;
