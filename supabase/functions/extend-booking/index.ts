// Aggiungere tempo a una sessione online prenotata, mentre si svolge (il «+» nella stanza). Solo il cliente.
// Corpo: { booking_id }                → { options: [{ minutes, amount_cents, available }] }  (cosa si può aggiungere e quanto costa)
//        { booking_id, minutes }       → { payment_id, client_secret, stripe_account, amount_cents }  (prepara il pagamento)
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

  const body = (await req.json().catch(() => ({}))) as { booking_id?: unknown; minutes?: unknown };
  const bookingId = typeof body.booking_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.booking_id) ? body.booking_id : null;
  if (!bookingId) return json({ error: 'bad_request' }, 400);
  const wanted = body.minutes === undefined ? null : Number(body.minutes);
  if (wanted !== null && !Number.isInteger(wanted)) return json({ error: 'bad_request' }, 400);

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: b } = await admin.from('bookings')
    .select('id, client_id, seller_id, service_id, service_title, place, status, starts_at, ends_at, package_id, slot_link_id, instant, price_cents')
    .eq('id', bookingId).maybeSingle();
  if (!b || b.client_id !== user.id) return json({ error: 'not_found' }, 404);
  if (b.place !== 'online' || b.status !== 'confirmed' || !b.service_id) return json({ error: 'not_extendable' }, 409);
  const now = Date.now();
  const start = Date.parse(b.starts_at);
  const end = Date.parse(b.ends_at);
  if (now < start || now >= end) return json({ error: 'not_in_progress' }, 409);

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

  // ---- pagamento del tempo in più ----
  const idx = priced.findIndex((c) => c.minutes === wanted);
  if (idx < 0) return json({ error: 'bad_request' }, 400);
  if (!availability[idx]) return json({ error: 'slot_unavailable' }, 409);
  if (seller?.selling_blocked_at) return json({ error: 'seller_blocked' }, 409);
  const pick = priced[idx];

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
      withholding_cents: pick.fees.withholdingCents, extends_booking_id: b.id, extension_minutes: pick.minutes, extension_price_cents: pick.priceCents,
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
