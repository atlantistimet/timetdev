-- =====================================================================
-- 0057 — Identità del venditore: logo, scelta Utente/Attività, nome e cognome separati
-- profiles.logo_path        logo commerciale (bucket pubblico "logos", una cartella per utente)
-- profiles.display_as       'person' (nome, cognome e foto) o 'business' (nome commerciale e logo): cosa vedono gli altri del venditore
-- profiles.first_name/last_name   nome e cognome separati; full_name resta il valore composto che usa il resto dell'app
-- =====================================================================
alter table public.profiles
  add column if not exists logo_path text,
  add column if not exists display_as text not null default 'person' check (display_as in ('person', 'business')),
  add column if not exists first_name text,
  add column if not exists last_name text;

-- chi appare come attività deve avere un nome commerciale
alter table public.profiles
  add constraint profiles_business_needs_trade_name check (display_as = 'person' or trade_name is not null);

-- nome e cognome dei profili esistenti: la prima parola è il nome, il resto il cognome
update public.profiles
set first_name = nullif(split_part(trim(full_name), ' ', 1), ''),
    last_name = nullif(trim(substr(trim(full_name), length(split_part(trim(full_name), ' ', 1)) + 1)), '')
where first_name is null and last_name is null and full_name <> '';

-- colonne pubbliche (0049): il resto di profiles è privato finché non si concede la lettura
grant select (logo_path, display_as, first_name, last_name) on public.profiles to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 10485760, allowed_mime_types = array['image/jpeg','image/png','image/webp'];

create policy logos_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'logos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy logos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'logos' and (storage.foldername(name))[1] = auth.uid()::text);
