// Mancia per il venditore di una sessione conclusa (addebito diretto sull'account del venditore). Il cliente paga solo la mancia;
// Timeet trattiene dal venditore il 5% (con IVA 22%), senza quota fissa (motore dei prezzi, tipo `tip`).
// Se la sessione è stata comprata da un'azienda e il venditore subisce ritenuta: mance disattivate (impostazione
// `tips_disabled_on_withholding`); se riattivate, si addebita il netto.
// Corpo: { booking_id | call_id, amount_cents } con importo da 1 € a 200 €. Solo il cliente della prenotazione o della chiamata, solo se è conclusa.
// Risposta: { paid: true, amount_cents } se per una chiamata si è addebitata la carta già salvata; altrimenti { client_secret, stripe_account, amount_cents } per il modulo di pagamento. Il pagamento si registra in `payments` con tip_booking_id o tip_call_id.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/http.ts';
import { stripeRequest, StripeError } from '../_shared/stripe.ts';
import { SELLER_PRICING_COLUMNS, tipFees } from '../_shared/fees.ts';
import { CLIENT_COLUMNS, sellerWithholding, setting } from '../_shared/business.ts';

type PI = { id: string; client_secret: string };
const MIN_TIP_CENTS = 100;
const MAX_TIP_CENTS = 20000;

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

  const body = (await req.json().catch(() => ({}))) as { booking_id?: string; call_id?: string; amount_cents?: number };
  const amount = body.amount_cents;
  if ((!body.booking_id === !body.call_id) || !Number.isInteger(amount) || amount! < MIN_TIP_CENTS || amount! > MAX_TIP_CENTS) return json({ error: 'bad_amount' }, 400);

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  // l'oggetto della mancia: una prenotazione conclusa oppure una chiamata conclusa
  let target: { id: string; client_id: string; seller_id: string; title: string | null };
  if (body.booking_id) {
    const { data: booking } = await admin.from('bookings').select('id, client_id, seller_id, status, service_title').eq('id', body.booking_id).maybeSingle();
    if (!booking || booking.client_id !== user.id) return json({ error: 'not_found' }, 404);
    if (booking.status !== 'completed') return json({ error: 'not_completed' }, 409);
    target = { id: booking.id, client_id: booking.client_id, seller_id: booking.seller_id, title: booking.service_title };
  } else {
    const { data: call } = await admin.from('calls').select('id, client_id, seller_id, status, service_title, billed_minutes').eq('id', body.call_id!).maybeSingle();
    if (!call || call.client_id !== user.id) return json({ error: 'not_found' }, 404);
    if (call.status !== 'ended' || !(call.billed_minutes > 0)) return json({ error: 'not_completed' }, 409);
    target = { id: call.id, client_id: call.client_id, seller_id: call.seller_id, title: call.service_title };
  }

  const [{ data: account }, { data: seller }] = await Promise.all([
    admin.from('stripe_accounts').select('stripe_account_id, charges_enabled').eq('seller_id', target.seller_id).maybeSingle(),
    admin.from('profiles').select(SELLER_PRICING_COLUMNS).eq('id', target.seller_id).maybeSingle(),
  ]);
  if (!account?.charges_enabled) return json({ error: 'seller_not_ready' }, 409);
  // la mancia segue come è stata comprata la sessione: privato o azienda
  let original = admin.from('payments').select(CLIENT_COLUMNS).eq('client_is_business', true).limit(1);
  if (body.booking_id) {
    const { data: b } = await admin.from('bookings').select('package_id').eq('id', target.id).single();
    original = b?.package_id ? original.eq('package_id', b.package_id) : original.eq('booking_id', target.id);
  } else original = original.eq('call_id', target.id);
  const { data: business } = await original;
  const client = (business?.[0] ?? {}) as Record<string, unknown>;
  const withholding = !!business?.length && client.client_tax_regime !== 'forfettario' && (await sellerWithholding(admin, target.seller_id));
  if (withholding && (await setting(admin, 'tips_disabled_on_withholding', true))) return json({ error: 'tips_disabled' }, 409);
  const fees = tipFees(amount!, seller, withholding);
  const fee = fees.applicationFeeCents;
  const charge = fees.totalChargeCents;
  const frozen = { withholding_cents: fees.withholdingCents, ...client };

  try {
    // Chiamata: la carta usata per la chiamata è già salvata sull'account del venditore → mancia con un solo tocco, senza reinserirla.
    if (body.call_id) {
      const { data: first } = await admin.from('payments').select('stripe_payment_intent_id').eq('call_id', target.id).eq('call_block', 0).maybeSingle();
      if (first) {
        try {
          const prev = await stripeRequest<{ payment_method: string | null; customer: string | null }>('GET', `/v1/payment_intents/${first.stripe_payment_intent_id}`, undefined, { stripeAccount: account.stripe_account_id });
          if (prev.payment_method && prev.customer) {
            const saved = await stripeRequest<{ id: string; status: string }>('POST', '/v1/payment_intents', {
              amount: charge, currency: 'eur', customer: prev.customer, payment_method: prev.payment_method, off_session: true, confirm: true, application_fee_amount: fee,
              description: `Mancia: ${target.title ?? ''}`,
              metadata: { tip_call_id: target.id, payer_id: user.id, seller_id: target.seller_id },
            }, { idempotencyKey: `timeet-tip-saved-${target.id}-${crypto.randomUUID()}`, stripeAccount: account.stripe_account_id });
            if (saved.status === 'succeeded') {
              await admin.from('payments').insert({
                payer_id: user.id, seller_id: target.seller_id, stripe_account_id: account.stripe_account_id, stripe_payment_intent_id: saved.id,
                status: 'pending', amount_cents: charge, ...frozen, application_fee_cents: fee, tip_call_id: target.id,
              });
              return json({ paid: true, amount_cents: charge });
            }
          }
        } catch (error) {
          console.error('Mancia con carta salvata non riuscita, si passa al modulo', error instanceof StripeError ? JSON.stringify(error.body) : error);
        }
      }
    }
    const pi = await stripeRequest<PI>('POST', '/v1/payment_intents', {
      amount: charge,
      currency: 'eur',
      application_fee_amount: fee,
      automatic_payment_methods: { enabled: true },
      description: `Mancia: ${target.title ?? ''}`,
      metadata: { [body.booking_id ? 'tip_booking_id' : 'tip_call_id']: target.id, payer_id: user.id, seller_id: target.seller_id },
    }, { idempotencyKey: `timeet-tip-${target.id}-${crypto.randomUUID()}`, stripeAccount: account.stripe_account_id });

    const { error: payError } = await admin.from('payments').insert({
      payer_id: user.id, seller_id: target.seller_id, stripe_account_id: account.stripe_account_id,
      stripe_payment_intent_id: pi.id, status: 'pending', amount_cents: charge, ...frozen, application_fee_cents: fee,
      ...(body.booking_id ? { tip_booking_id: target.id } : { tip_call_id: target.id }),
    });
    if (payError) throw payError;
    return json({ client_secret: pi.client_secret, stripe_account: account.stripe_account_id, amount_cents: charge });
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
