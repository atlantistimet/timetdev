-- Promemoria d'ingresso alle sessioni online (stanza video): 10 minuti prima dell'inizio, a cliente e venditore,
-- una notifica «session_starting» (push compresa, categoria prenotazioni) che apre la stanza.
-- Una sola per persona e prenotazione. Solo sessioni online, confermate e già pagate (pagamento incassato).
create or replace function public.notify_sessions_starting() returns integer language plpgsql security definer set search_path = public as $$
declare n int := 0; b record;
begin
  for b in
    select bk.id, bk.client_id, bk.seller_id, bk.service_title, bk.starts_at
      from bookings bk
     where bk.place = 'online' and bk.status = 'confirmed'
       and bk.starts_at > now() and bk.starts_at <= now() + interval '10 minutes'
       and exists (select 1 from payments p where p.status = 'captured' and (p.booking_id = bk.id or (bk.package_id is not null and p.package_id = bk.package_id)))
  loop
    if not exists (select 1 from notifications x where x.user_id = b.client_id and x.kind = 'session_starting' and x.ref_id = b.id) then
      perform notif_push(b.client_id, 'session_starting', 'bookings', b.id, jsonb_build_object('name', notif_name(b.seller_id), 'title', b.service_title, 'starts_at', b.starts_at));
      n := n + 1;
    end if;
    if not exists (select 1 from notifications x where x.user_id = b.seller_id and x.kind = 'session_starting' and x.ref_id = b.id) then
      perform notif_push(b.seller_id, 'session_starting', 'bookings', b.id, jsonb_build_object('name', notif_name(b.client_id), 'title', b.service_title, 'starts_at', b.starts_at));
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.notify_sessions_starting() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule('session-room-reminder') from cron.job where jobname = 'session-room-reminder';
    perform cron.schedule('session-room-reminder', '* * * * *', 'select public.notify_sessions_starting()');
  end if;
end $$;
