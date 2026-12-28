-- Aggiungere tempo a una sessione online già prenotata, mentre si svolge (il «+» nella stanza).
-- Il tempo in più si paga con un pagamento a parte (`payments.extends_booking_id`): quando Stripe lo conferma, la fine della
-- prenotazione si sposta e il documento fiscale della prenotazione si ricalcola, così la fatturazione resta UNA sola e segue la
-- fiscalità della prima prenotazione (regime, aliquota, ritenuta, dati del cliente: copiati dal primo pagamento).
-- Le righe «una per prenotazione» di `payments` (booking_id) restano com'erano: annullamenti, scadenze e rimborsi non cambiano.

alter table payments
  add column if not exists extends_booking_id uuid references bookings(id),
  add column if not exists extension_minutes integer check (extension_minutes is null or extension_minutes > 0),
  add column if not exists extension_price_cents integer check (extension_price_cents is null or extension_price_cents > 0),
  add column if not exists extension_client_fee_cents integer,
  add column if not exists extension_seller_fee_cents integer,
  add column if not exists extension_applied_at timestamptz;

create index if not exists payments_extends_booking on payments(extends_booking_id) where extends_booking_id is not null;

alter table payments drop constraint if exists payments_one_target;
alter table payments add constraint payments_one_target
  check (num_nonnulls(booking_id, package_id, call_id, tip_booking_id, tip_call_id, extends_booking_id) = 1);

-- Applica un prolungamento pagato. Si chiama dal webhook quando il pagamento risulta incassato; è idempotente.
-- Se non si può (prenotazione annullata o finita, slot occupato nel frattempo, documento già rilasciato) solleva un errore:
-- il webhook rimborsa il pagamento.
create or replace function apply_booking_extension(p_payment uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  pay payments;
  b bookings;
  d fiscal_documents;
  v_total integer;
  v_taxable integer;
begin
  select * into pay from payments where id = p_payment for update;
  if not found or pay.extends_booking_id is null or pay.status <> 'captured' then return false; end if;
  if pay.extension_applied_at is not null then return true; end if;

  select * into b from bookings where id = pay.extends_booking_id for update;
  if not found or b.status <> 'confirmed' then raise exception 'booking_not_extendable'; end if;
  if b.ends_at <= now() then raise exception 'too_late'; end if;

  -- il documento deve essere ancora da rilasciare: se è già stato emesso non si può ricalcolare
  -- il documento è quello della prenotazione o, per le sessioni di un pacchetto, quello del pacchetto
  select * into d from fiscal_documents
   where subject_type = case when b.package_id is not null then 'package'::fiscal_subject else 'booking'::fiscal_subject end
     and subject_id = coalesce(b.package_id, b.id) and kind = 'documento' for update;
  if found and d.status not in ('atteso', 'in_ritardo') then raise exception 'doc_issued'; end if;

  -- il vincolo anti-sovrapposizione sulle prenotazioni solleva 23P01 se nel frattempo qualcuno ha preso lo slot dopo
  update bookings set
    ends_at = ends_at + make_interval(mins => pay.extension_minutes),
    price_cents = price_cents + pay.extension_price_cents,
    client_fee_cents = client_fee_cents + coalesce(pay.extension_client_fee_cents, 0),
    seller_fee_cents = seller_fee_cents + coalesce(pay.extension_seller_fee_cents, 0)
  where id = b.id;

  if d.id is not null then
    v_total := d.original_total_cents + pay.extension_price_cents;
    v_taxable := fiscal_taxable(v_total, d.vat_rate);
    update fiscal_documents set
      original_total_cents = v_total, total_cents = v_total, taxable_cents = v_taxable, vat_cents = v_total - v_taxable,
      charged_cents = d.charged_cents + greatest(coalesce(nullif(pay.captured_cents, 0), pay.amount_cents), 1),
      withholding_cents = d.withholding_cents + coalesce(pay.withholding_cents, 0)
    where id = d.id;
  end if;

  update payments set extension_applied_at = now() where id = pay.id;
  return true;
end $$;
revoke execute on function apply_booking_extension(uuid) from public, anon, authenticated;
