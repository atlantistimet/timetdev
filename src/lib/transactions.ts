import { supabase } from '@/lib/supabase';
import type { FiscalDoc } from '@/lib/fiscal-docs';

/** Entrate = pagamenti in cui sono il venditore; uscite = quelli che ho fatto io. */
export type Direction = 'in' | 'out';
export type Transaction = {
  id: string;
  direction: Direction;
  kind: 'booking' | 'package' | 'call' | 'tip';
  title: string;
  /** L'altra persona: il cliente per le entrate, il venditore per le uscite. */
  otherId: string;
  otherName: string;
  otherAvatar: string | null;
  at: string;
  /** Entrate: netto (senza commissione e rimborsi). Uscite: quanto ho speso, tolti i rimborsi. */
  amountCents: number;
  /** Quanto è rimasto addebitato al cliente. */
  grossCents: number;
  feeCents: number;
  refundedCents: number;
  withholdingCents: number;
  minutes: number | null;
  bookingId: string | null;
  packageId: string | null;
  callId: string | null;
  tipBookingId: string | null;
  tipCallId: string | null;
};

export type Transactions = { totalCents: number; count: number; feeCents: number; items: Transaction[] };

type Person = { full_name: string; avatar_path: string | null };
type Row = {
  id: string;
  status: string;
  captured_cents: number;
  refunded_cents: number;
  application_fee_cents: number;
  application_fee_refunded_cents: number;
  booking_id: string | null;
  package_id: string | null;
  call_id: string | null;
  tip_booking_id: string | null;
  tip_call_id: string | null;
  call_minutes: number | null;
  withholding_cents: number;
  created_at: string;
  payer_id: string;
  seller_id: string;
  other: Person | Person[] | null;
};

const COLUMNS =
  'id, status, captured_cents, refunded_cents, application_fee_cents, application_fee_refunded_cents, booking_id, package_id, call_id, tip_booking_id, tip_call_id, call_minutes, withholding_cents, created_at, payer_id, seller_id';

export async function loadTransactions(me: string, direction: Direction, fromIso: string, toIso: string): Promise<{ data: Transactions | null; errorKey: string | null }> {
  const incoming = direction === 'in';
  const { data, error } = await supabase
    .from('payments')
    .select(`${COLUMNS}, other:profiles!${incoming ? 'payments_payer_id_fkey' : 'payments_seller_id_fkey'}(full_name, avatar_path)`)
    .eq(incoming ? 'seller_id' : 'payer_id', me)
    .in('status', ['captured', 'refunded'])
    .gte('created_at', fromIso)
    .lt('created_at', toIso)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) return { data: null, errorKey: 'errors.generic' };
  const rows = (data ?? []) as unknown as Row[];

  const bookingIds = [...new Set(rows.map((r) => r.booking_id).filter((x): x is string => !!x))];
  const titles: Record<string, string> = {};
  if (bookingIds.length > 0) {
    const { data: b } = await supabase.from('bookings').select('id, service_title').in('id', bookingIds);
    for (const x of (b ?? []) as { id: string; service_title: string }[]) titles[x.id] = x.service_title;
  }

  let total = 0;
  let fees = 0;
  const items = rows.map((r): Transaction => {
    const person = Array.isArray(r.other) ? r.other[0] : r.other;
    const fee = r.application_fee_cents - r.application_fee_refunded_cents;
    const gross = r.captured_cents - r.refunded_cents;
    const amount = incoming ? gross - fee : gross;
    total += amount;
    fees += fee;
    return {
      id: r.id,
      direction,
      kind: r.tip_booking_id || r.tip_call_id ? 'tip' : r.call_id ? 'call' : r.package_id ? 'package' : 'booking',
      title: r.booking_id ? (titles[r.booking_id] ?? '') : '',
      otherId: incoming ? r.payer_id : r.seller_id,
      otherName: person?.full_name ?? '',
      otherAvatar: person?.avatar_path ?? null,
      at: r.created_at,
      amountCents: amount,
      grossCents: gross,
      feeCents: fee,
      refundedCents: r.refunded_cents,
      withholdingCents: r.status === 'refunded' ? 0 : r.withholding_cents,
      minutes: r.call_minutes,
      bookingId: r.booking_id,
      packageId: r.package_id,
      callId: r.call_id,
      tipBookingId: r.tip_booking_id,
      tipCallId: r.tip_call_id,
    };
  });
  return { data: { totalCents: total, count: items.length, feeCents: fees, items }, errorKey: null };
}

/** Documenti fiscali di un pagamento: il documento e l'eventuale nota di credito, non quelli annullati. */
export function docsForTransaction(tx: Transaction, docs: FiscalDoc[]): FiscalDoc[] {
  const subjectId = tx.kind === 'tip' ? tx.id : (tx.callId ?? tx.packageId ?? tx.bookingId);
  return docs.filter((d) => d.status !== 'annullato' && d.subject_type === tx.kind && d.subject_id === subjectId);
}

/** La prenotazione o la chiamata da aprire per un pagamento (per un pacchetto: la prima sessione). */
export async function transactionTarget(tx: Transaction): Promise<{ type: 'session' | 'call'; id: string } | null> {
  const callId = tx.callId ?? tx.tipCallId;
  if (callId) return { type: 'call', id: callId };
  const bookingId = tx.bookingId ?? tx.tipBookingId;
  if (bookingId) return { type: 'session', id: bookingId };
  if (!tx.packageId) return null;
  const { data } = await supabase.from('bookings').select('id').eq('package_id', tx.packageId).order('starts_at').limit(1).maybeSingle();
  const first = data as { id: string } | null;
  return first ? { type: 'session', id: first.id } : null;
}
