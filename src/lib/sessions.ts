import { FunctionsHttpError } from '@supabase/supabase-js';
import { Platform, Share } from 'react-native';
import { CHECKIN_OPENS_MIN, checkinRole, type CheckinRole } from '@/lib/checkin';
import { identityOf, shortName } from '@/lib/identity';
import { supabase } from '@/lib/supabase';

export type PlaceInfo = { kind: 'sede' | 'domicilio'; name: string; street?: string; number?: string | null; postal_code?: string | null; city: string; province: string | null; lat?: number | null; lng?: number | null; radius_km?: number; fee_cents: number };

export type SessionDetail = {
  id: string;
  client_id: string;
  seller_id: string;
  service_id: string | null;
  service_title: string;
  description: string | null;
  starts_at: string;
  ends_at: string;
  place: 'online' | 'sede' | 'domicilio';
  client_address: string | null;
  /** Copia del luogo (o dell'area) al momento della prenotazione, con l'indirizzo completo (migrazione 0063). */
  place_info: PlaceInfo | null;
  price_cents: number;
  extra_cents: number;
  client_fee_cents: number;
  seller_fee_cents: number;
  status: 'confirmed' | 'completed' | 'cancelled' | 'no_show';
  refund_cents: number;
  package_id: string | null;
  checked_in_at: string | null; // check-in con QR (sessioni in presenza)
  checked_in_by: string | null;
  auto_no_show_at: string | null; // assenza segnata in automatico: 24 ore per correggere o contestare
  packagePosition: { index: number; total: number } | null;
  client: { full_name: string; handle: string | null; avatar_path: string | null; logo?: boolean };
  seller: { full_name: string; handle: string | null; avatar_path: string | null; logo?: boolean };
  paid: boolean; // pagamento incassato
  withholdingCents: number;
  tipsDisabled: boolean;
  tipsCents: number; // mance incassate
  review: { rating: number; body: string | null } | null;
  requests: { kind: 'receipt' | 'invoice'; status: 'open' | 'done' }[];
};

type Person = { full_name: string; handle: string | null; avatar_path: string | null; logo?: boolean };
type SellerRow = Person & { trade_name?: string | null; logo_path?: string | null; display_as?: string | null };
type Row = Omit<SessionDetail, 'description' | 'packagePosition' | 'client' | 'seller' | 'paid' | 'tipsCents' | 'review' | 'requests'> & {
  clientp: Person | Person[] | null;
  sellerp: SellerRow | SellerRow[] | null;
};
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

/** Il venditore come lo vede chi compra: persona (nome e foto) o attività (nome commerciale e logo). */
function sellerOf(row: SellerRow | null): Person {
  if (!row) return { full_name: '', handle: null, avatar_path: null };
  const id = identityOf(row);
  return { full_name: id.name, handle: row.handle, avatar_path: id.path, logo: id.logo };
}

export async function loadSession(id: string): Promise<SessionDetail | null> {
  const { data } = await supabase
    .from('bookings')
    .select(
      'id, client_id, seller_id, service_id, service_title, starts_at, ends_at, place, client_address, place_info, price_cents, extra_cents, client_fee_cents, seller_fee_cents, status, refund_cents, package_id, checked_in_at, checked_in_by, auto_no_show_at, clientp:profiles!bookings_client_id_fkey(full_name, handle, avatar_path), sellerp:profiles!bookings_seller_id_fkey(full_name, handle, avatar_path, trade_name, logo_path, display_as)',
    )
    .eq('id', id)
    .maybeSingle();
  if (!data) return null;
  const row = data as unknown as Row;
  const [service, payments, tips, review, requests, pack] = await Promise.all([
    row.service_id ? supabase.from('services').select('description').eq('id', row.service_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from('payments').select('*').or(row.package_id ? `package_id.eq.${row.package_id}` : `booking_id.eq.${row.id}`),
    supabase.from('payments').select('captured_cents, status').eq('tip_booking_id', row.id),
    supabase.from('reviews').select('rating, body').eq('booking_id', row.id).maybeSingle(),
    supabase.from('invoice_requests').select('kind, status').eq('booking_id', row.id),
    row.package_id ? supabase.from('bookings').select('id, price_cents, extra_cents').eq('package_id', row.package_id).order('starts_at') : Promise.resolve({ data: null }),
  ]);
  const packRows = (pack.data ?? []) as { id: string; price_cents: number; extra_cents: number }[];
  const packIds = packRows.map((b) => b.id);
  // acquisto come azienda: la ritenuta di questa sessione (per un pacchetto, la sua quota) e se le mance sono spente
  const bought = (payments.data ?? []) as { status: string; withholding_cents: number; client_is_business: boolean; client_tax_regime?: string | null }[];
  const withheld = bought.reduce((s, p) => s + (p.status === 'canceled' ? 0 : p.withholding_cents), 0);
  const packTotal = packRows.reduce((s, b) => s + b.price_cents + b.extra_cents, 0);
  const withholdingCents = packTotal > 0 ? Math.round((withheld * (row.price_cents + row.extra_cents)) / packTotal) : withheld;
  let tipsDisabled = false;
  if (bought.some((p) => p.client_is_business && p.client_tax_regime !== 'forfettario')) {
    const { data: info } = await supabase.rpc('checkout_info', { p_seller: row.seller_id });
    tipsDisabled = !!((Array.isArray(info) ? info[0] : info) as { tips_disabled?: boolean } | null)?.tips_disabled;
  }
  const { clientp, sellerp, ...rest } = row;
  return {
    ...rest,
    description: (service.data as { description: string | null } | null)?.description ?? null,
    packagePosition: packIds.length > 0 ? { index: packIds.indexOf(row.id) + 1, total: packIds.length } : null,
    client: one(clientp) ?? { full_name: '', handle: null, avatar_path: null },
    seller: sellerOf(one(sellerp)),
    paid: ((payments.data ?? []) as { status: string }[]).some((p) => p.status === 'captured' || p.status === 'refunded'),
    withholdingCents,
    tipsDisabled,
    tipsCents: ((tips.data ?? []) as { captured_cents: number; status: string }[]).reduce((s, p) => s + (p.status === 'captured' ? p.captured_cents : 0), 0),
    review: (review.data as { rating: number; body: string | null } | null) ?? null,
    requests: (requests.data ?? []) as SessionDetail['requests'],
  };
}

export async function requestInvoice(bookingId: string, requesterId: string, kind: 'receipt' | 'invoice', details: string): Promise<string | null> {
  const { error } = await supabase.from('invoice_requests').insert({ booking_id: bookingId, requester_id: requesterId, kind, details: details.trim() || null });
  if (!error) return null;
  return error.code === '23505' ? 'session.requestExists' : 'errors.generic';
}

export async function createTipPayment(target: string | { callId: string }, amountCents: number): Promise<{ payment: { client_secret: string; stripe_account: string; amount_cents: number } | null; paid?: boolean; errorKey: string | null }> {
  const { data, error } = await supabase.functions.invoke<{ client_secret?: string; stripe_account?: string; amount_cents: number; paid?: boolean }>('create-tip-payment', {
    body: typeof target === 'string' ? { booking_id: target, amount_cents: amountCents } : { call_id: target.callId, amount_cents: amountCents },
  });
  if (!error && data?.paid) return { payment: null, paid: true, errorKey: null };
  if (!error && data?.client_secret && data.stripe_account) return { payment: { client_secret: data.client_secret, stripe_account: data.stripe_account, amount_cents: data.amount_cents }, errorKey: null };
  if (error instanceof FunctionsHttpError) {
    const body = (await error.context.json().catch(() => null)) as { error?: string } | null;
    if (body?.error === 'bad_amount' || body?.error === 'not_completed' || body?.error === 'seller_not_ready' || body?.error === 'tips_disabled') return { payment: null, errorKey: `session.tipErrors.${body.error}` };
  }
  return { payment: null, errorKey: 'errors.generic' };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Riepilogo da stampare: sul web apre la stampa del browser, sul telefono il foglio di condivisione con il testo. */
export async function printSummary(title: string, lines: string[]): Promise<void> {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font-family:Inter,Arial,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#111}h1{font-size:22px}p{margin:6px 0;font-size:15px}</style></head><body><h1>${esc(title)}</h1>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</body></html>`,
    );
    w.document.close();
    w.focus();
    w.print();
    return;
  }
  await Share.share({ title, message: `${title}\n\n${lines.join('\n')}` });
}

/** Token per entrare nella stanza video di una sessione online (il server decide se è il momento e se si può). */
export async function bookingRoomToken(bookingId: string): Promise<{ data: { url: string; token: string; room: string } | null; errorKey: string | null }> {
  const { data, error } = await supabase.functions.invoke<{ url: string; token: string; room: string }>('booking-room-token', { body: { booking_id: bookingId } });
  if (!error && data) return { data, errorKey: null };
  if (error instanceof FunctionsHttpError) {
    const body = (await error.context.json().catch(() => null)) as { error?: string } | null;
    if (body?.error && ['too_early', 'too_late', 'not_paid', 'not_confirmed', 'not_online', 'livekit_not_configured'].includes(body.error)) return { data: null, errorKey: `session.roomErrors.${body.error}` };
  }
  return { data: null, errorKey: 'errors.generic' };
}

export type OpenSession = { id: string; title: string; starts_at: string; other: string; place: 'online' | 'sede' | 'domicilio'; role: CheckinRole };

/** La prossima sessione che si può già aprire, pagata e confermata: online da 10 minuti prima, di persona da 15 (apre il check-in), fino alla fine. */
export async function loadRoomOpen(me: string): Promise<OpenSession | null> {
  const now = Date.now();
  const { data } = await supabase.from('bookings')
    .select('id, service_title, starts_at, ends_at, package_id, client_id, seller_id, place')
    .or(`client_id.eq.${me},seller_id.eq.${me}`)
    .eq('status', 'confirmed')
    .lte('starts_at', new Date(now + CHECKIN_OPENS_MIN * 60_000).toISOString())
    .gte('ends_at', new Date(now).toISOString())
    .order('starts_at').limit(5);
  const rows = ((data ?? []) as { id: string; service_title: string; starts_at: string; ends_at: string; package_id: string | null; client_id: string; seller_id: string; place: 'online' | 'sede' | 'domicilio' }[])
    // l'ingresso nella stanza si apre 10 minuti prima, il check-in di persona 15
    .filter((r) => r.place !== 'online' || new Date(r.starts_at).getTime() <= now + 10 * 60_000);
  if (rows.length === 0) return null;
  const ids = rows.map((r) => r.id);
  const pkgs = rows.map((r) => r.package_id).filter((x): x is string => !!x);
  const filter = [`booking_id.in.(${ids.join(',')})`, ...(pkgs.length ? [`package_id.in.(${pkgs.join(',')})`] : [])].join(',');
  const { data: pays } = await supabase.from('payments').select('booking_id, package_id').eq('status', 'captured').or(filter);
  const paid = (pays ?? []) as { booking_id: string | null; package_id: string | null }[];
  const hit = rows.find((r) => paid.some((p) => p.booking_id === r.id || (!!r.package_id && p.package_id === r.package_id)));
  if (!hit) return null;
  const otherId = hit.client_id === me ? hit.seller_id : hit.client_id;
  const { data: prof } = await supabase.from('profiles').select('full_name, trade_name, logo_path, display_as').eq('id', otherId).maybeSingle();
  const id = identityOf(prof as { full_name: string; trade_name: string | null; logo_path: string | null; display_as: string | null } | null);
  return { id: hit.id, title: hit.service_title, starts_at: hit.starts_at, other: shortName(id.name, id.logo), place: hit.place, role: checkinRole(hit, me) };
}

export type ExtendOption = { minutes: number; amount_cents: number; available: boolean };
const EXTEND_ERRORS = ['not_extendable', 'not_in_progress', 'not_paid', 'doc_issued', 'seller_not_ready', 'seller_blocked', 'slot_unavailable', 'payment_in_progress', 'request_closed'];

async function callExtend<T>(body: Record<string, unknown>): Promise<{ data: T | null; errorKey: string | null }> {
  const { data, error } = await supabase.functions.invoke<T>('extend-booking', { body });
  if (!error && data) return { data, errorKey: null };
  if (error instanceof FunctionsHttpError) {
    const res = (await error.context.json().catch(() => null)) as { error?: string } | null;
    if (res?.error && EXTEND_ERRORS.includes(res.error)) return { data: null, errorKey: `session.extend.errors.${res.error}` };
  }
  return { data: null, errorKey: 'errors.generic' };
}

/** Quanto tempo si può aggiungere a una sessione in corso e quanto costa (solo il cliente; errore se non si può prolungare). */
export const extendOptions = (bookingId: string) => callExtend<{ options: ExtendOption[] }>({ booking_id: bookingId });

/** Richiesta di tempo in più (migrazione 0062): il cliente la manda, il venditore accetta o rifiuta, poi il cliente paga. */
export type ExtensionRequest = {
  id: string; booking_id: string; client_id: string; seller_id: string; minutes: number;
  price_cents: number; total_charge_cents: number; extra_income_cents: number; total_income_cents: number; total_minutes: number;
  new_ends_at: string; status: 'pending' | 'accepted' | 'declined' | 'expired' | 'canceled'; expires_at: string; pay_until: string | null;
};
const REQUEST_COLUMNS = 'id, booking_id, client_id, seller_id, minutes, price_cents, total_charge_cents, extra_income_cents, total_income_cents, total_minutes, new_ends_at, status, expires_at, pay_until';

/** Cliente: chiede al venditore di aggiungere tempo (il venditore ha 60 secondi e riceve una notifica). */
export const extendRequest = (bookingId: string, minutes: number) =>
  callExtend<{ request_id: string; expires_at: string }>({ booking_id: bookingId, minutes });

/** Venditore: accetta o rifiuta la richiesta. */
export const extendRespond = (requestId: string, accept: boolean) =>
  callExtend<{ status: 'accepted' | 'declined' }>({ request_id: requestId, action: accept ? 'accept' : 'decline' });

/** Cliente, a richiesta accettata: prepara il pagamento; l'app lo paga con il pannello di Stripe e la fine si sposta quando Stripe conferma. */
export const extendPay = (requestId: string) =>
  callExtend<{ payment_id: string; client_secret: string; stripe_account: string; amount_cents: number }>({ request_id: requestId, pay: true });

export async function loadExtensionRequest(requestId: string): Promise<ExtensionRequest | null> {
  const { data } = await supabase.from('booking_extension_requests').select(REQUEST_COLUMNS).eq('id', requestId).maybeSingle();
  return (data as ExtensionRequest | null) ?? null;
}

/** Venditore: la richiesta ancora aperta (in attesa di risposta e non scaduta) di una sessione, se c'è. */
export async function loadPendingExtensionRequest(bookingId: string): Promise<ExtensionRequest | null> {
  const { data } = await supabase.from('booking_extension_requests').select(REQUEST_COLUMNS)
    .eq('booking_id', bookingId).eq('status', 'pending').gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  return (data as ExtensionRequest | null) ?? null;
}

/** Fine attuale della prenotazione (cambia se qualcuno aggiunge tempo). */
export async function loadBookingEnd(bookingId: string): Promise<number | null> {
  const { data } = await supabase.from('bookings').select('ends_at').eq('id', bookingId).maybeSingle();
  return data ? new Date((data as { ends_at: string }).ends_at).getTime() : null;
}

// ---------- Interruzione consensuale (migrazione 0064) ----------
// Chiunque dei due chiede di interrompere la sessione in corso, l'altro ha 60 secondi per rispondere (funzione `interrupt-booking`).
// Regole e importi: specifica «Interruzione consensuale»; il conto si fissa quando si preme «Interrompi».
export type InterruptRule = 'client_before_half' | 'client_after_half' | 'seller';
export type InterruptQuote = {
  rule: InterruptRule; booked_minutes: number; used_minutes: number; paid_cents: number;
  charge_cents: number; refund_cents: number; storno_cents: number; penalty_cents: number;
};
export type InterruptionRequest = {
  id: string; booking_id: string; requested_by: string; client_id: string; seller_id: string; rule: InterruptRule;
  booked_minutes: number; used_minutes: number; paid_cents: number; charge_cents: number; refund_cents: number;
  storno_cents: number; penalty_cents: number; status: 'pending' | 'accepted' | 'declined' | 'expired' | 'canceled'; expires_at: string;
};
const INTERRUPT_COLUMNS = 'id, booking_id, requested_by, client_id, seller_id, rule, booked_minutes, used_minutes, paid_cents, charge_cents, refund_cents, storno_cents, penalty_cents, status, expires_at';
const INTERRUPT_ERRORS = ['not_interruptible', 'not_started', 'already_ended', 'not_paid', 'request_open', 'cooldown', 'request_closed', 'stripe_error'];

async function callInterrupt<T>(body: Record<string, unknown>): Promise<{ data: T | null; errorKey: string | null; retryAt?: string }> {
  const { data, error } = await supabase.functions.invoke<T>('interrupt-booking', { body });
  if (!error && data) return { data, errorKey: null };
  if (error instanceof FunctionsHttpError) {
    const res = (await error.context.json().catch(() => null)) as { error?: string; retry_at?: string } | null;
    if (res?.error && INTERRUPT_ERRORS.includes(res.error)) return { data: null, errorKey: `session.interrupt.errors.${res.error}`, retryAt: res.retry_at };
  }
  return { data: null, errorKey: 'errors.generic' };
}

/** Anteprima per chi sta per chiedere: regola applicata, minuti e importi (errore se non si può interrompere). */
export const interruptPreview = (bookingId: string) => callInterrupt<InterruptQuote>({ booking_id: bookingId, preview: true });

/** Chiede di interrompere: l'altro riceve una notifica e ha 60 secondi. */
export const interruptRequest = (bookingId: string) =>
  callInterrupt<InterruptQuote & { request_id: string; expires_at: string }>({ booking_id: bookingId });

/** L'altra parte accetta (rimborsi e fine della sessione) o rifiuta. */
export const interruptRespond = (requestId: string, accept: boolean) =>
  callInterrupt<{ status: 'accepted' | 'declined'; refund_cents?: number }>({ request_id: requestId, action: accept ? 'accept' : 'decline' });

/** Chi ha chiesto ritira la richiesta. */
export const interruptCancel = (requestId: string) => callInterrupt<{ status: 'canceled' }>({ request_id: requestId, action: 'cancel' });

export async function loadInterruptionRequest(requestId: string): Promise<InterruptionRequest | null> {
  const { data } = await supabase.from('booking_interruption_requests').select(INTERRUPT_COLUMNS).eq('id', requestId).maybeSingle();
  return (data as InterruptionRequest | null) ?? null;
}

/** La richiesta di interruzione ancora aperta di una sessione (in attesa e non scaduta), se c'è: chi risponde la vede comparire, chi ha chiesto ne segue l'esito. */
export async function loadPendingInterruption(bookingId: string): Promise<InterruptionRequest | null> {
  const { data } = await supabase.from('booking_interruption_requests').select(INTERRUPT_COLUMNS)
    .eq('booking_id', bookingId).eq('status', 'pending').gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  return (data as InterruptionRequest | null) ?? null;
}
