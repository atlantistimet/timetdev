// Interruzione consensuale di una sessione in corso (migrazione 0064). Chiunque dei due la chiede, l'altro ha 60 secondi per rispondere.
// Corpo: { booking_id, preview: true }          → anteprima per chi vuole chiedere: { rule, used_minutes, booked_minutes, paid_cents, charge_cents, refund_cents, storno_cents, penalty_cents }
//        { booking_id }                        → crea la richiesta (importi fissati adesso) e avvisa l'altro: { request_id, expires_at, ...importi }
//        { request_id, action: accept|decline } → risponde l'altro; accettando: rimborsi, fine della sessione «adesso», stanza chiusa
//        { request_id, action: cancel }        → chi ha chiesto ritira la richiesta
// Regole e formule: `_shared/interrupt.ts`. Il rimborso è sull'account del venditore (addebito diretto) con la commissione Timeet che
// torna in proporzione, come negli annullamenti. Il documento fiscale si riduce da solo (trigger dei rimborsi, 0050/0064).
// Si interrompe una sessione pagata, confermata e già iniziata: online = il venditore è entrato nella stanza (`seller_joined_at`),
// di persona = c'è il check-in. Il tempo si conta dal più tardi tra l'orario prenotato e quell'inizio.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/http.ts';
import { stripeRequest, StripeError } from '../_shared/stripe.ts';
import { livekitConfigured, livekitDeleteRoom } from '../_shared/livekit.ts';
import { COOLDOWN_MS, REQUEST_TTL_MS, interruptCharge, usedMinutes, type InterruptResult, type InterruptRole } from '../_shared/interrupt.ts';

type Booking = {
  id: string; client_id: string; seller_id: string; service_title: string | null; place: string; status: string;
  starts_at: string; ends_at: string; package_id: string | null; price_cents: number; extra_cents: number; client_fee_cents: number;
  checked_in_at: string | null; seller_joined_at: string | null;
};
type Pay = {
  id: string; status: string; amount_cents: number; refunded_cents: number; application_fee_cents: number; application_fee_refunded_cents: number;
  withholding_cents: number | null; stripe_payment_intent_id: string; stripe_account_id: string;
};
type ExtPay = Pay & { extension_minutes: number; extension_price_cents: number; extension_client_fee_cents: number | null; extension_applied_at: string | null };
type Req = {
  id: string; booking_id: string; requested_by: string; client_id: string; seller_id: string; rule: string; booked_minutes: number; used_minutes: number;
  paid_cents: number; charge_cents: number; refund_cents: number; storno_cents: number; penalty_cents: number;
  parts: { payment_id: string; refund_cents: number }[]; status: string; expires_at: string;
};

const PAY_COLUMNS = 'id, status, amount_cents, refunded_cents, application_fee_cents, application_fee_refunded_cents, withholding_cents, stripe_payment_intent_id, stripe_account_id';
const amounts = (r: InterruptResult) => ({
  rule: r.rule, used_minutes: r.usedMin, paid_cents: r.paidCents, charge_cents: r.chargeCents, refund_cents: r.refundCents, storno_cents: r.stornoCents, penalty_cents: r.penaltyCents,
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'unauthorized' }, 401);
  const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: 'unauthorized' }, 401);
  const user = userData.user;

  const body = (await req.json().catch(() => ({}))) as { booking_id?: unknown; request_id?: unknown; action?: unknown; preview?: unknown };
  const uuid = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  let bookingId = uuid(body.booking_id);
  const requestId = uuid(body.request_id);
  const action = body.action === 'accept' || body.action === 'decline' || body.action === 'cancel' ? body.action : null;
  if (requestId && !action) return json({ error: 'bad_request' }, 400);

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  let request: Req | null = null;
  if (requestId) {
    const { data } = await admin.from('booking_interruption_requests').select('*').eq('id', requestId).maybeSingle();
    if (!data) return json({ error: 'not_found' }, 404);
    request = data as Req;
    bookingId = request.booking_id;
  }
  if (!bookingId) return json({ error: 'bad_request' }, 400);

  const { data: bRow } = await admin.from('bookings')
    .select('id, client_id, seller_id, service_title, place, status, starts_at, ends_at, package_id, price_cents, extra_cents, client_fee_cents, checked_in_at, seller_joined_at')
    .eq('id', bookingId).maybeSingle();
  const b = bRow as Booking | null;
  if (!b || (b.client_id !== user.id && b.seller_id !== user.id)) return json({ error: 'not_found' }, 404);
  const me: InterruptRole = b.client_id === user.id ? 'client' : 'seller';
  const otherId = me === 'client' ? b.seller_id : b.client_id;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const notify = async (userId: string, kind: string, payload: Record<string, unknown>) => {
    const { error } = await admin.from('notifications').insert({ user_id: userId, kind, ref_table: 'bookings', ref_id: b.id, payload });
    if (error) console.error('Notifica non creata', kind, error);
  };
  const nameOf = async (id: string) => ((await admin.from('profiles').select('full_name').eq('id', id).maybeSingle()).data as { full_name?: string } | null)?.full_name ?? '';

  // ---- risposte a una richiesta esistente ----
  if (request) {
    if (action === 'cancel') {
      if (request.requested_by !== user.id) return json({ error: 'not_found' }, 404);
      await admin.from('booking_interruption_requests').update({ status: 'canceled', responded_at: nowIso }).eq('id', request.id).eq('status', 'pending');
      return json({ status: 'canceled' });
    }
    if (request.requested_by === user.id) return json({ error: 'not_found' }, 404); // risponde l'altro, non chi ha chiesto
    if (request.status !== 'pending') return json({ error: 'request_closed' }, 409);

    if (action === 'decline') {
      await admin.from('booking_interruption_requests').update({ status: 'declined', responded_at: nowIso }).eq('id', request.id).eq('status', 'pending');
      await notify(request.requested_by, 'interruption_declined', { name: await nameOf(user.id), title: b.service_title, place: b.place });
      return json({ status: 'declined' });
    }

    // accetta: la richiesta deve essere viva e la sessione ancora in corso
    const closeAsExpired = async () => {
      await admin.from('booking_interruption_requests').update({ status: 'expired', responded_at: nowIso }).eq('id', request!.id).eq('status', 'pending');
      return json({ error: 'request_closed' }, 409);
    };
    if (Date.parse(request.expires_at) < now) return await closeAsExpired();
    if (b.status !== 'confirmed' || Date.parse(b.ends_at) <= now) return await closeAsExpired();

    const ids = request.parts.map((p) => p.payment_id);
    const { data: payRows } = await admin.from('payments').select(PAY_COLUMNS).in('id', ids);
    const pays = new Map(((payRows ?? []) as Pay[]).map((p) => [p.id, p]));
    // se nel frattempo i pagamenti sono cambiati (un prolungamento pagato, un rimborso) gli importi non valgono più
    const stillPaid = request.parts.reduce((n, p) => n + (pays.get(p.payment_id) ? pays.get(p.payment_id)!.amount_cents - pays.get(p.payment_id)!.refunded_cents : 0), 0);
    if (request.parts.some((p) => !pays.get(p.payment_id) || pays.get(p.payment_id)!.status !== 'captured') || (!b.package_id && stillPaid !== request.paid_cents)) return await closeAsExpired();

    const { data: claimed } = await admin.from('booking_interruption_requests').update({ status: 'accepted', responded_at: nowIso }).eq('id', request.id).eq('status', 'pending').select('id');
    if (!claimed || claimed.length === 0) return json({ error: 'request_closed' }, 409);

    // rimborsi: uno per pagamento (sessione e prolungamenti), chiave di idempotenza per richiesta e pagamento
    let refunded = 0;
    let failed = false;
    for (const part of request.parts) {
      if (part.refund_cents <= 0) continue;
      const p = pays.get(part.payment_id)!;
      try {
        await stripeRequest('POST', '/v1/refunds', {
          payment_intent: p.stripe_payment_intent_id, amount: part.refund_cents, refund_application_fee: true,
          metadata: { booking_id: b.id, interrupted_by: request.requested_by, interruption_request_id: request.id },
        }, { stripeAccount: p.stripe_account_id, idempotencyKey: `timeet-interrupt-${request.id}-${p.id}` });
        const feeRefunded = Math.round((p.application_fee_cents * part.refund_cents) / p.amount_cents);
        const total = p.refunded_cents + part.refund_cents;
        await admin.from('payments').update({
          refunded_cents: total, application_fee_refunded_cents: p.application_fee_refunded_cents + feeRefunded,
          status: total >= p.amount_cents ? 'refunded' : 'captured',
        }).eq('id', p.id);
        refunded += part.refund_cents;
      } catch (e) {
        failed = true;
        console.error('Rimborso dell\'interruzione fallito', request.id, p.id, e instanceof StripeError ? JSON.stringify(e.body) : e);
        break;
      }
    }
    if (failed && refunded === 0) {
      // nessun rimborso è partito: la richiesta torna in attesa, la sessione continua
      await admin.from('booking_interruption_requests').update({ status: 'pending', responded_at: null }).eq('id', request.id);
      return json({ error: 'stripe_error' }, 502);
    }
    // se un rimborso è partito e un altro no, si chiude comunque e resta traccia nei log per la correzione a mano
    const endsAt = new Date(Math.max(now, Date.parse(b.starts_at) + 60_000)).toISOString();
    await admin.from('bookings').update({ ends_at: endsAt, interrupted_at: nowIso, interrupted_by: request.requested_by, interrupt_refund_cents: refunded }).eq('id', b.id);
    await admin.from('booking_extension_requests').update({ status: 'canceled', responded_at: nowIso }).eq('booking_id', b.id).in('status', ['pending', 'accepted']);
    if (b.place === 'online' && livekitConfigured()) await livekitDeleteRoom(`booking-${b.id}`).catch((e) => console.error('Chiusura stanza fallita', b.id, e));
    await notify(request.requested_by, 'interruption_accepted', { name: await nameOf(user.id), title: b.service_title, refund: refunded, place: b.place });
    return json({ status: 'accepted', refund_cents: refunded, partial: failed });
  }

  // ---- nuova richiesta (o anteprima) ----
  if (b.status !== 'confirmed') return json({ error: 'not_interruptible' }, 409);
  const start = Date.parse(b.starts_at);
  const end = Date.parse(b.ends_at);
  if (now >= end) return json({ error: 'already_ended' }, 409);
  const began = b.place === 'online' ? b.seller_joined_at : b.checked_in_at;
  if (now < start || !began) return json({ error: 'not_started' }, 409);
  const since = Math.max(start, Date.parse(began));

  // pagamenti: la sessione (o la quota nel pacchetto) e i prolungamenti già applicati
  const { data: basePay } = await admin.from('payments').select(PAY_COLUMNS).eq(b.package_id ? 'package_id' : 'booking_id', b.package_id ?? b.id).maybeSingle();
  if (!basePay || (basePay as Pay).status !== 'captured') return json({ error: 'not_paid' }, 409);
  const bp = basePay as Pay;
  const { data: extRows } = await admin.from('payments')
    .select(`${PAY_COLUMNS}, extension_minutes, extension_price_cents, extension_client_fee_cents, extension_applied_at`)
    .eq('extends_booking_id', b.id).eq('status', 'captured').not('extension_applied_at', 'is', null);
  const exts = (extRows ?? []) as ExtPay[];
  const extraMin = exts.reduce((n, p) => n + p.extension_minutes, 0);
  const bookedMin = Math.round((end - start) / 60_000) - extraMin;
  if (bookedMin <= 0) return json({ error: 'not_interruptible' }, 409);

  // quota pagata per la sessione base: pagamento intero, o per i pacchetti la sua parte (come negli annullamenti)
  let baseShare = bp.amount_cents - bp.refunded_cents;
  if (b.package_id) {
    baseShare = b.price_cents - exts.reduce((n, p) => n + p.extension_price_cents, 0) + b.extra_cents + (b.client_fee_cents - exts.reduce((n, p) => n + (p.extension_client_fee_cents ?? 0), 0));
    if (bp.withholding_cents) {
      const { data: all } = await admin.from('bookings').select('price_cents, extra_cents').eq('package_id', b.package_id);
      const total = (all ?? []).reduce((sum, x) => sum + x.price_cents + x.extra_cents, 0);
      if (total > 0) baseShare -= Math.round((bp.withholding_cents * (b.price_cents - exts.reduce((n, p) => n + p.extension_price_cents, 0) + b.extra_cents)) / total);
    }
    baseShare = Math.min(baseShare, bp.amount_cents - bp.refunded_cents);
  }
  const result = interruptCharge({
    by: me, bookedMin, extraMin, usedMin: usedMinutes(since, now),
    parts: [
      { paymentId: bp.id, kind: 'base', paidCents: baseShare },
      ...exts.map((p) => ({ paymentId: p.id, kind: 'ext' as const, paidCents: p.amount_cents - p.refunded_cents })),
    ],
  });

  if (body.preview === true) return json({ booked_minutes: bookedMin, ...amounts(result) });

  // richieste vecchie ancora «in attesa» si chiudono; una richiesta viva blocca le altre; dopo un no si aspetta
  await admin.from('booking_interruption_requests').update({ status: 'expired', responded_at: nowIso }).eq('booking_id', b.id).eq('status', 'pending').lt('expires_at', nowIso);
  const { count: open } = await admin.from('booking_interruption_requests').select('id', { count: 'exact', head: true }).eq('booking_id', b.id).eq('status', 'pending');
  if ((open ?? 0) > 0) return json({ error: 'request_open' }, 409);
  const { data: last } = await admin.from('booking_interruption_requests').select('created_at').eq('booking_id', b.id).eq('requested_by', user.id)
    .gt('created_at', new Date(now - COOLDOWN_MS).toISOString()).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (last) return json({ error: 'cooldown', retry_at: new Date(Date.parse((last as { created_at: string }).created_at) + COOLDOWN_MS).toISOString() }, 409);

  const expiresAt = new Date(now + REQUEST_TTL_MS).toISOString();
  const { data: created, error: insError } = await admin.from('booking_interruption_requests').insert({
    booking_id: b.id, requested_by: user.id, client_id: b.client_id, seller_id: b.seller_id, rule: result.rule, booked_minutes: bookedMin, used_minutes: result.usedMin,
    paid_cents: result.paidCents, charge_cents: result.chargeCents, refund_cents: result.refundCents, storno_cents: result.stornoCents, penalty_cents: result.penaltyCents,
    parts: result.parts.map((p) => ({ payment_id: p.paymentId, refund_cents: p.refundCents })), expires_at: expiresAt,
  }).select('id').single();
  if (insError || !created) {
    console.error('Richiesta di interruzione non creata', insError);
    return json({ error: insError?.code === '23505' ? 'request_open' : 'server_error' }, insError?.code === '23505' ? 409 : 500);
  }
  await notify(otherId, 'interruption_request', { name: await nameOf(user.id), title: b.service_title, by: me, place: b.place });
  return json({ request_id: (created as { id: string }).id, expires_at: expiresAt, booked_minutes: bookedMin, ...amounts(result) });
});
