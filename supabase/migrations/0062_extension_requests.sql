-- Prolungamento di una sessione prenotata: prima lo accetta il venditore, poi paga il cliente.
-- Il cliente (il «+» nella stanza) manda una RICHIESTA con i minuti scelti; il venditore ha 60 secondi per accettare o rifiutare
-- (e riceve una notifica push); se accetta, il cliente ha qualche minuto per pagare con il flusso di 0061 (pagamento a parte
-- che sposta la fine e ricalcola il documento unico). Se rifiuta o non risponde, la durata resta quella prenotata.
-- Le richieste non si scrivono dall'app: solo la funzione `extend-booking` (service role). Cliente e venditore le leggono.

create table if not exists public.booking_extension_requests (
  id                  uuid primary key default gen_random_uuid(),
  booking_id          uuid not null references public.bookings(id) on delete cascade,
  client_id           uuid not null references public.profiles(id),
  seller_id           uuid not null references public.profiles(id),
  minutes             integer not null check (minutes > 0),
  -- numeri mostrati al venditore, fissati alla richiesta (centesimi, minuti)
  price_cents         integer not null check (price_cents > 0),   -- prezzo del tempo in più (base)
  total_charge_cents  integer not null check (total_charge_cents > 0), -- quanto paga il cliente
  extra_income_cents  integer not null,                            -- ulteriore incasso del venditore
  total_income_cents  integer not null,                            -- incasso totale della sessione con il tempo in più
  total_minutes       integer not null,                            -- durata totale con il tempo in più
  new_ends_at         timestamptz not null,                        -- fine stimata
  status              text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'expired', 'canceled')),
  expires_at          timestamptz not null,                        -- limite per rispondere (60 secondi)
  pay_until           timestamptz,                                 -- dopo l'accettazione: limite per pagare
  responded_at        timestamptz,
  created_at          timestamptz not null default now()
);
create index if not exists booking_extension_requests_booking on public.booking_extension_requests(booking_id, created_at desc);

alter table public.booking_extension_requests enable row level security;
drop policy if exists booking_extension_requests_read on public.booking_extension_requests;
create policy booking_extension_requests_read on public.booking_extension_requests for select to authenticated
  using (auth.uid() in (client_id, seller_id));
revoke all on public.booking_extension_requests from anon, authenticated;
grant select on public.booking_extension_requests to authenticated;

-- il pagamento sa a quale richiesta accettata appartiene: una richiesta si paga una sola volta
alter table public.payments
  add column if not exists extension_request_id uuid references public.booking_extension_requests(id);
create index if not exists payments_extension_request on public.payments(extension_request_id) where extension_request_id is not null;
