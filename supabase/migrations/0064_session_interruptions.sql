-- Interruzione consensuale di una sessione in corso: chiunque dei due la chiede, l'altro ha 60 secondi per accettare o rifiutare.
-- Se accetta, la sessione finisce subito e il cliente ritira la parte non dovuta (regole e importi in `interrupt.ts`, funzione
-- `interrupt-booking`). Il conto si fissa al momento della richiesta e si conserva qui, con le righe di storno della ricevuta.
-- Le richieste non si scrivono dall'app: solo la funzione `interrupt-booking` (service role). Cliente e venditore le leggono.

-- ---------------------------------------------------------------------------------------------------------------
-- Prenotazioni: quando il venditore è entrato nella stanza (inizio del conteggio per le sessioni online) e l'interruzione
-- ---------------------------------------------------------------------------------------------------------------
alter table public.bookings
  add column if not exists seller_joined_at timestamptz,
  add column if not exists interrupted_at timestamptz,
  add column if not exists interrupted_by uuid references public.profiles(id),
  add column if not exists interrupt_refund_cents integer check (interrupt_refund_cents is null or interrupt_refund_cents >= 0);

-- ---------------------------------------------------------------------------------------------------------------
-- Richieste di interruzione
-- ---------------------------------------------------------------------------------------------------------------
create table if not exists public.booking_interruption_requests (
  id              uuid primary key default gen_random_uuid(),
  booking_id      uuid not null references public.bookings(id) on delete cascade,
  requested_by    uuid not null references public.profiles(id),
  client_id       uuid not null references public.profiles(id),
  seller_id       uuid not null references public.profiles(id),
  -- regola applicata e numeri fissati alla richiesta (centesimi, minuti)
  rule            text not null check (rule in ('client_before_half', 'client_after_half', 'seller')),
  booked_minutes  integer not null check (booked_minutes > 0),
  used_minutes    integer not null check (used_minutes > 0),
  paid_cents      integer not null check (paid_cents >= 0),    -- pagato (sessione + prolungamenti), al netto dei rimborsi già fatti
  charge_cents    integer not null check (charge_cents >= 0),  -- quanto resta al venditore
  refund_cents    integer not null check (refund_cents >= 0),  -- quanto torna al cliente
  storno_cents    integer not null check (storno_cents >= 0),  -- riga «storno» della ricevuta
  penalty_cents   integer not null default 0 check (penalty_cents >= 0), -- riga «riduzione del 25%» (solo se chiede il venditore)
  parts           jsonb not null default '[]',                 -- rimborso per pagamento: [{ payment_id, refund_cents }]
  status          text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'expired', 'canceled')),
  expires_at      timestamptz not null,                        -- limite per rispondere (60 secondi)
  responded_at    timestamptz,
  created_at      timestamptz not null default now(),
  check (requested_by in (client_id, seller_id)),
  check (charge_cents + refund_cents = paid_cents)
);
create index if not exists booking_interruption_requests_booking on public.booking_interruption_requests(booking_id, created_at desc);
create unique index if not exists booking_interruption_requests_one_pending on public.booking_interruption_requests(booking_id) where status = 'pending';

alter table public.booking_interruption_requests enable row level security;
drop policy if exists booking_interruption_requests_read on public.booking_interruption_requests;
create policy booking_interruption_requests_read on public.booking_interruption_requests for select to authenticated
  using (auth.uid() in (client_id, seller_id));
revoke all on public.booking_interruption_requests from anon, authenticated;
grant select on public.booking_interruption_requests to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Documento fiscale: anche il rimborso dei pagamenti dei prolungamenti (`extends_booking_id`) riduce il documento della sessione.
-- Come prima per i pagamenti della prenotazione, del pacchetto, della chiamata e delle mance; in più il rimborso si somma su tutti
-- i pagamenti del soggetto (sessione + prolungamenti), perché `charged_cents` del documento li comprende tutti.
-- ---------------------------------------------------------------------------------------------------------------
create or replace function fiscal_doc_on_refund() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_doc fiscal_documents;
  v_subject fiscal_subject;
  v_subject_id uuid;
  v_pkg uuid;
  v_refunded_all integer;   -- rimborsato in tutto, su tutti i pagamenti del soggetto
  v_kept integer;           -- parte del documento che resta al venditore
  v_delta integer;          -- quota del documento rimborsata ora
  v_taxable integer;
  v_note uuid;
begin
  if coalesce(new.refunded_cents, 0) <= coalesce(old.refunded_cents, 0) then return new; end if;
  if new.booking_id is not null then v_subject := 'booking'; v_subject_id := new.booking_id;
  elsif new.package_id is not null then v_subject := 'package'; v_subject_id := new.package_id;
  elsif new.call_id is not null then v_subject := 'call'; v_subject_id := new.call_id;
  elsif new.extends_booking_id is not null then
    select package_id into v_pkg from bookings where id = new.extends_booking_id;
    if v_pkg is not null then v_subject := 'package'; v_subject_id := v_pkg;
    else v_subject := 'booking'; v_subject_id := new.extends_booking_id;
    end if;
  else v_subject := 'tip'; v_subject_id := new.id;
  end if;

  select * into v_doc from fiscal_documents where subject_type = v_subject and subject_id = v_subject_id and kind = 'documento' for update;
  if not found then return new; end if;

  if v_subject = 'call' then
    select coalesce(sum(refunded_cents), 0)::integer into v_refunded_all from payments where call_id = new.call_id;
  elsif v_subject = 'booking' then
    select coalesce(sum(refunded_cents), 0)::integer into v_refunded_all from payments
     where booking_id = v_subject_id or extends_booking_id = v_subject_id;
  elsif v_subject = 'package' then
    select coalesce(sum(refunded_cents), 0)::integer into v_refunded_all from payments
     where package_id = v_subject_id or extends_booking_id in (select id from bookings where package_id = v_subject_id);
  else
    v_refunded_all := new.refunded_cents;
  end if;
  v_kept := greatest(v_doc.original_total_cents - round(least(v_refunded_all, v_doc.charged_cents)::numeric * v_doc.original_total_cents / v_doc.charged_cents)::integer, 0);

  if v_doc.status in ('atteso', 'in_ritardo') then
    if v_kept = 0 then
      update fiscal_documents set status = 'annullato' where id = v_doc.id;
    else
      v_taxable := fiscal_taxable(v_kept, v_doc.vat_rate);
      update fiscal_documents set total_cents = v_kept, taxable_cents = v_taxable, vat_cents = v_kept - v_taxable where id = v_doc.id;
    end if;
  elsif v_doc.status in ('rilasciato', 'dichiarato') then
    -- quanto è già stato rettificato con note precedenti
    select v_doc.total_cents - coalesce(sum(total_cents), 0)::integer - v_kept into v_delta
      from fiscal_documents where parent_id = v_doc.id and status <> 'annullato';
    if v_delta > 0 then
      v_taxable := fiscal_taxable(v_delta, v_doc.vat_rate);
      insert into fiscal_documents (kind, parent_id, subject_type, subject_id, seller_id, client_id, doc_type, vat_rate, withholding,
                                    original_total_cents, charged_cents, taxable_cents, vat_cents, withholding_cents, total_cents, due_at)
      values ('nota_credito', v_doc.id, v_doc.subject_type, v_doc.subject_id, v_doc.seller_id, v_doc.client_id, v_doc.doc_type,
              v_doc.vat_rate, false, v_delta, v_doc.charged_cents, v_taxable, v_delta - v_taxable, 0, v_delta, now() + interval '12 days')
      returning id into v_note;
      perform fiscal_doc_notify(v_note, v_doc.seller_id, 'fiscal_credit_note');
    end if;
  end if;
  return new;
end $$;
