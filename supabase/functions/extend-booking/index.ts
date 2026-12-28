// Aggiungere tempo a una sessione online prenotata, mentre si svolge (il «+» nella stanza).
// Prima lo accetta il venditore (60 secondi, con notifica push), poi paga il cliente (migrazione 0062).
// Corpo: { booking_id }                       → cliente: { options: [{ minutes, amount_cents, available }] }  (cosa si può aggiungere e quanto costa)
//        { booking_id, minutes }              → cliente: { request_id, expires_at }  (manda la richiesta al venditore)
//        { request_id, action: accept|decline } → venditore: risponde alla richiesta ({ status })
//        { request_id, pay: true }            → cliente, a richiesta accettata: { payment_id, client_secret, stripe_account, amount_cents }
// Il tempo in più è libero solo se il venditore è libero subito dopo la fine (stessa disponibilità della prenotazione) e si
// aggiunge ai blocchi (servizio a blocchi: un blocco alla volta, entro il massimo di blocchi di fila) o ai minuti (servizio a
// tempo: tariffa oraria, entro la durata massima). Prezzi e commissioni sono quelli del servizio, calcolati qui con le stesse
// regole della prenotazione; la fiscalità è quella del primo pagamento (regime, aliquota, ritenuta, dati cliente copiati).
// Quando il pagamento è incassato, il webhook sposta la fine con `apply_booking_extension` (migrazione 0061) o rimborsa.
// Valgono anche le sessioni nate da un link «Invia slot» e quelle dentro un pacchetto: il prezzo è la tariffa effettiva della
// prenotazione (sconti compresi), il documento da aggiornare è quello del pacchetto. Non si prolunga se il documento è già rilasciato.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/http.ts';
import { bookingFees, packageFees, SELLER_PRICING_COLUMNS } from '../_shared/fees.ts';
import { stripeRequest, StripeError } from '../_shared/stripe.ts';
import { CLIENT_COLUMNS } from '../_shared/business.ts';

type PI = { id: string; client_secret: string };
const TIMED_STEPS = [15, 30, 45, 60];
const GUARD_MS = 15 * 60_000; // a una «immediata» serve libertà anche per il tempo necessario a pagare
const REQUEST_TTL_MS = 60_000; // tempo del venditore per rispondere
const PAY_WINDOW_MS = 5 * 60_000; // tempo del cliente per pagare dopo l'accettazione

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

  const body = (await req.json().catch(() => ({}))) as { booking_id?: unknown; minutes?: unknown; request_id?: unknown; action?: unknown; pay?: unknown };
  const uuid = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  let bookingId = uuid(body.booking_id);
  const requestId = uuid(body.request_id);
  const action = body.action === 'accept' || body.action === 'decline' ? body.action : null;
  const wantsPay = body.pay === true;
  let wanted = body.minutes === undefined ? null : Number(body.minutes);
  if (wanted !== null && !Number.isInteger(wanted)) return json({ error: 'bad_request' }, 400);
  if (requestId && !action && !wantsPay) return json({ error: 'bad_request' }, 400);

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  type Req = { id: string; booking_id: string; client_id: string; seller_id: string; minutes: number; status: string; expires_at: string; pay_until: string | null; new_ends_at: string };
  let request: Req | null = null;
  if (requestId) {
    const { data } = await admin.from('booking_extension_requests').select('id, booking_id, client_id, seller_id, minutes, status, expires_at, pay_until, new_ends_at').eq('id', requestId).maybeSingle();
    if (!data) return json({ error: 'not_found' }, 404);
    request = data as Req;
    bookingId = request.booking_id;
    wanted = request.minutes;
  }
  if (!bookingId) return json({ error: 'bad_request' }, 400);

  const { data: b } = await admin.from('bookings')
    .select('id, client_id, seller_id, service_id, service_title, place, status, starts_at, ends_at, package_id, slot_link_id, instant, price_cents')
    .eq('id', bookingId).maybeSingle();
  // chi risponde è il venditore; chi chiede e paga è il cliente
  if (!b || user.id !== (action ? b.seller_id : b.client_id)) return json({ error: 'not_found' }, 404);
  if (b.place !== 'online' || b.status !== 'confirmed' || !b.service_id) return json({ error: 'not_extendable' }, 409);
  const now = Date.now();
  const start = Date.parse(b.starts_at);
  const end = Date.parse(b.ends_at);
  if (now < start || now >= end) return json({ error: 'not_in_progress' }, 409);

  if (action === 'decline') {
    if (request!.status !== 'pending') return json({ error: 'request_closed' }, 409);
    await admin.from('booking_extension_requests').update({ status: 'declined', responded_at: new Date().toISOString() }).eq('id', request!.id).eq('status', 'pending');
    return json({ status: 'declined' });
  }
  if (action === 'accept' && (request!.status !== 'pending' || Date.parse(request!.expires_at) < now)) return json({ error: 'request_closed' }, 409);
  if (wantsPay && (request!.client_id !== user.id || request!.status !== 'accepted' || !request!.pay_until || Date.parse(request!.pay_until) < now)) return json({ error: 'request_closed' }, 409);
  // se nel frattempo la fine si è spostata (un'altra richiesta pagata), questa non vale più
  if (request && end + request.minutes * 60_000 !== Date.parse(request.new_ends_at)) return json({ error: 'request_closed' }, 409);

  // il primo pagamento (incassato) è la base: da lì si copiano i dati fiscali e del cliente
  const { data: first } = await admin.from('payments')
    .select(`id, status, stripe_account_id, doc_type, vat_rate, seller_withholding, withholding_cents, ${CLIENT_COLUMNS}`)
    .eq(b.package_id ? 'package_id' : 'booking_id', b.package_id ?? b.id).maybeSingle();
  if (!first || first.status !== 'captured') return json({ error: 'not_paid' }, 409);
  const { data: doc } = await admin.from('fiscal_documents').select('status').eq('subject_type', b.package_id ? 'package' : 'booking').eq('subject_id', b.package_id ?? b.id).eq('kind', 'documento').maybeSingle();
  if (doc && !['atteso', 'in_ritardo'].includes(doc.status)) return json({ error: 'doc_issued' }, 409);

  const [{ data: service }, { data: seller }, { data: account }] = await Promise.all([
    admin.from('services').select('id, kind, title, active, pricing, price_cents, duration_min, max_consecutive, max_duration_min').eq('id', b.service_id).maybeSingle(),
    admin.from('profiles').select(`${SELLER_PRICING_COLUMNS}, available_until, selling_blocked_at`).eq('id', b.seller_id).single(),
    admin.from('stripe_accounts').select('stripe_account_id, charges_enabled').eq('seller_id', b.seller_id).maybeSingle(),
  ]);
  if (!service || service.kind !== 'slot' || !service.price_cents || !service.duration_min) return json({ error: 'not_extendable' }, 409);
  if (!account?.charges_enabled) return json({ error: 'seller_not_ready' }, 409);

  // cosa si può aggiungere
  const curMin = Math.round((end - start) / 60_000);
  // prezzo = tariffa effettiva della prenotazione (sconto di offerta, link o pacchetto compreso), al minuto
  const priceFor = (minutes: number) => Math.round((b.price_cents * minutes) / curMin);
  const plain = !b.package_id && !b.slot_link_id; // i limiti del servizio valgono per le prenotazioni normali; link e pacchetti hanno durate proprie
  const candidates: { minutes: number; priceCents: number }[] = [];
  if (service.pricing === 'timed') {
    for (const m of TIMED_STEPS) if (curMin + m <= (plain ? (service.max_duration_min ?? 0) : 480)) candidates.push({ minutes: m, priceCents: priceFor(m) });
  } else {
    const blocks = Math.max(1, Math.round(curMin / service.duration_min));
    const room = Math.min(plain ? (service.max_consecutive ?? 1) - blocks : Math.floor((480 - curMin) / service.duration_min), 3);
    for (let n = 1; n <= room; n++) candidates.push({ minutes: n * service.duration_min, priceCents: priceFor(n * service.duration_min) });
  }
  candidates.splice(0, candidates.length, ...candidates.filter((c) => c.priceCents > 0));
  if (candidates.length === 0) return json({ error: 'not_extendable' }, 409);

  const withholding = (first.withholding_cents ?? 0) > 0;
  const feesFor = b.package_id ? packageFees : bookingFees;
  const priced = candidates.map((c) => ({ ...c, fees: feesFor(c.priceCents, seller, withholding) }));

  // il venditore deve essere libero subito dopo la fine: stessa disponibilità della prenotazione (o la sua disponibilità «ora»)
  const freeFor = async (minutes: number): Promise<boolean> => {
    const newEnd = new Date(end + minutes * 60_000);
    if (b.slot_link_id) { // un link ha giorni e fasce propri: conta solo che il venditore non abbia altro subito dopo
      const { count } = await admin.from('bookings').select('id', { count: 'exact', head: true })
        .eq('seller_id', b.seller_id).eq('status', 'confirmed').neq('id', b.id)
        .lt('starts_at', newEnd.toISOString()).gt('ends_at', new Date(end).toISOString());
      return (count ?? 0) === 0;
    }
    if (b.instant) {
      if (!seller!.available_until || new Date(seller!.available_until).getTime() < newEnd.getTime()) return false;
      const { count } = await admin.from('bookings').select('id', { count: 'exact', head: true })
        .eq('seller_id', b.seller_id).eq('status', 'confirmed').neq('id', b.id)
        .lt('starts_at', new Date(newEnd.getTime() + GUARD_MS).toISOString()).gt('ends_at', new Date(end).toISOString());
      return (count ?? 0) === 0;
    }
    const { data: covered, error } = await admin.rpc('schedule_covers', {
      p_seller: b.seller_id, p_service: service.id, p_offer: null,
      p_start: new Date(end).toISOString(), p_end: newEnd.toISOString(), p_subtract_busy: true,
    });
    if (error) { console.error('schedule_covers', error); return false; }
    return !!covered;
  };
  const availability = await Promise.all(priced.map((c) => freeFor(c.minutes)));

  if (wanted === null) {
    return json({ options: priced.map((c, i) => ({ minutes: c.minutes, amount_cents: c.fees.totalChargeCents, available: availability[i] })) });
  }

  const idx = priced.findIndex((c) => c.minutes === wanted);
  if (idx < 0) return json({ error: request ? 'request_closed' : 'bad_request' }, request ? 409 : 400);
  if (!availability[idx]) {
    if (request) await admin.from('booking_extension_requests').update({ status: 'expired', responded_at: new Date().toISOString() }).eq('id', request.id).in('status', ['pending', 'accepted']);
    return json({ error: 'slot_unavailable' }, 409);
  }
  if (seller?.selling_blocked_at) return json({ error: 'seller_blocked' }, 409);
  const pick = priced[idx];

  // ---- il venditore accetta ----
  if (action === 'accept') {
    const payUntil = new Date(now + PAY_WINDOW_MS).toISOString();
    const { data: done } = await admin.from('booking_extension_requests')
      .update({ status: 'accepted', responded_at: new Date().toISOString(), pay_until: payUntil }).eq('id', request!.id).eq('status', 'pending').select('id');
    if (!done || done.length === 0) return json({ error: 'request_closed' }, 409);
    return json({ status: 'accepted', pay_until: payUntil });
  }

  // ---- il cliente chiede: la richiesta va al venditore, il pagamento viene dopo ----
  if (!wantsPay) {
    // incasso del venditore: quello della sessione (prezzo di base + tempo già aggiunto) più questo tempo
    const { data: done } = await admin.from('payments').select('amount_cents, application_fee_cents, extension_price_cents').eq('extends_booking_id', b.id).eq('status', 'captured');
    const extPaid = (done ?? []) as { amount_cents: number; application_fee_cents: number; extension_price_cents: number }[];
    const basePrice = Math.max(0, b.price_cents - extPaid.reduce((n, p) => n + p.extension_price_cents, 0));
    const baseFees = feesFor(basePrice, seller, withholding);
    const incomeOf = (f: { totalChargeCents: number; applicationFeeCents: number }) => f.totalChargeCents - f.applicationFeeCents;
    const extra = incomeOf(pick.fees);
    const totalIncome = incomeOf(baseFees) + extPaid.reduce((n, p) => n + p.amount_cents - p.application_fee_cents, 0) + extra;

    await admin.from('booking_extension_requests').update({ status: 'canceled', responded_at: new Date().toISOString() }).eq('booking_id', b.id).in('status', ['pending', 'accepted']);
    const expiresAt = new Date(now + REQUEST_TTL_MS).toISOString();
    const { data: created, error: insError } = await admin.from('booking_extension_requests').insert({
      booking_id: b.id, client_id: b.client_id, seller_id: b.seller_id, minutes: pick.minutes, price_cents: pick.priceCents,
      total_charge_cents: pick.fees.totalChargeCents, extra_income_cents: extra, total_income_cents: totalIncome,
      total_minutes: curMin + pick.minutes, new_ends_at: new Date(end + pick.minutes * 60_000).toISOString(), expires_at: expiresAt,
    }).select('id').single();
    if (insError || !created) { console.error('Richiesta non creata', insError); return json({ error: 'server_error' }, 500); }
    const { data: who } = await admin.from('profiles').select('full_name').eq('id', b.client_id).maybeSingle();
    const { error: notifError } = await admin.from('notifications').insert({
      user_id: b.seller_id, kind: 'extension_request', ref_table: 'bookings', ref_id: b.id,
      payload: { name: (who as { full_name?: string } | null)?.full_name ?? '', title: b.service_title, minutes: pick.minutes },
    });
    if (notifError) console.error('Notifica non creata', notifError);
    return json({ request_id: created.id, expires_at: expiresAt });
  }

  // ---- pagamento del tempo in più (richiesta accettata) ----
  const { count: alreadyPaid } = await admin.from('payments').select('id', { count: 'exact', head: true }).eq('extension_request_id', request!.id).eq('status', 'captured');
  if ((alreadyPaid ?? 0) > 0) return json({ error: 'request_closed' }, 409);

  // un tentativo lasciato a metà (pannello chiuso senza pagare) non deve restare pagabile dopo
  const { data: stale } = await admin.from('payments').select('id, stripe_payment_intent_id, stripe_account_id')
    .eq('extends_booking_id', b.id).eq('status', 'pending');
  for (const s of stale ?? []) {
    try {
      await stripeRequest('POST', `/v1/payment_intents/${s.stripe_payment_intent_id}/cancel`, {}, { stripeAccount: s.stripe_account_id, idempotencyKey: `timeet-ext-cancel-${s.id}` });
      await admin.from('payments').update({ status: 'canceled' }).eq('id', s.id).eq('status', 'pending');
    } catch (e) {
      const code = e instanceof StripeError ? (e.body as { error?: { code?: string } })?.error?.code : null;
      if (code === 'payment_intent_unexpected_state') return json({ error: 'payment_in_progress' }, 409); // già pagato: lo applica il webhook
      console.error('Annullamento tentativo fallito', s.id, e);
      return json({ error: 'server_error' }, 500);
    }
  }

  const paymentId = crypto.randomUUID();
  try {
    const pi = await stripeRequest<PI>('POST', '/v1/payment_intents', {
      amount: pick.fees.totalChargeCents, currency: 'eur', application_fee_amount: pick.fees.applicationFeeCents,
      automatic_payment_methods: { enabled: true }, description: `${b.service_title ?? service.title} (+${pick.minutes} min)`,
      metadata: { booking_id: b.id, extension_minutes: String(pick.minutes), payer_id: user.id, seller_id: b.seller_id },
    }, { idempotencyKey: `timeet-ext-${paymentId}`, stripeAccount: account.stripe_account_id });

    const client = Object.fromEntries(Object.entries(first as unknown as Record<string, unknown>).filter(([k]) => k.startsWith('client_')));
    const { error: payError } = await admin.from('payments').insert({
      id: paymentId, payer_id: user.id, seller_id: b.seller_id, stripe_account_id: account.stripe_account_id, stripe_payment_intent_id: pi.id,
      status: 'pending', amount_cents: pick.fees.totalChargeCents, application_fee_cents: pick.fees.applicationFeeCents,
      withholding_cents: pick.fees.withholdingCents, extends_booking_id: b.id, extension_minutes: pick.minutes, extension_price_cents: pick.priceCents, extension_request_id: request!.id,
      extension_client_fee_cents: pick.fees.clientFeeCents, extension_seller_fee_cents: pick.fees.sellerFeeCents,
      // fiscalità della prima prenotazione: congelata qui, non riletta dal profilo di oggi
      doc_type: first.doc_type, vat_rate: first.vat_rate, seller_withholding: first.seller_withholding, ...client,
    });
    if (payError) {
      await stripeRequest('POST', `/v1/payment_intents/${pi.id}/cancel`, {}, { stripeAccount: account.stripe_account_id }).catch(() => null);
      throw payError;
    }
    return json({ payment_id: paymentId, client_secret: pi.client_secret, stripe_account: account.stripe_account_id, amount_cents: pick.fees.totalChargeCents });
  } catch (error) {
    if (error instanceof StripeError) {
      const detail = (error.body as { error?: { code?: string; message?: string } })?.error;
      console.error('Errore Stripe', JSON.stringify(error.body));
      return json({ error: 'stripe_error', code: detail?.code ?? null, message: detail?.message ?? null }, 502);
    }
    console.error('Errore imprevisto', error);
    return json({ error: 'server_error' }, 500);
  }
});
