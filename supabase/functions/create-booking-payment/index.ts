// Prenota uno slot e prepara il pagamento (addebito diretto sull'account Stripe del venditore).
// Corpo: { service_id, starts_at (ISO), place: 'online'|'sede'|'domicilio', client_address?, offer_id? }
// In alternativa a service_id: { code, ... } per prenotare da un link "Invia slot" (prezzo, durata, luoghi, giorni e fasce del link).
// Con offer_id vale il prezzo scontato e la durata dell'offerta, se lo slot rientra nella sua validità.
// Con instant: true ("Prenota subito", venditore Disponibile ora) la sessione parte adesso, anche a tempo o a più blocchi,
// purché finisca entro la sua disponibilità.
// Con as_business: true si compra per la propria attività (dati verificati da `vat-check`): se il venditore subisce
// ritenuta si addebita il netto. Risposta: { booking_id, client_secret, stripe_account, amount_cents, withholding_cents }
// Il prezzo, le commissioni e l'orario si leggono dal database: dal client si fidano solo gli identificativi.
// La prenotazione nasce "confirmed" (il vincolo del database impedisce le sovrapposizioni) e viene annullata
// se il pagamento non parte o fallisce (webhook).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/http.ts';
import { bookingFees, SELLER_PRICING_COLUMNS } from '../_shared/fees.ts';
import { STANDARD_TIERS } from '../_shared/cancel.ts';
import { discountedCents, offerApplies, type Validity } from '../_shared/validity.ts';
import { stripeRequest, StripeError } from '../_shared/stripe.ts';
import { businessFor } from '../_shared/business.ts';
import { cancelUnpaidAttempts } from '../_shared/retry.ts';
import { checkHomeArea, loadArea, loadPlace, placeInfo, areaInfo, cleanAddress, formatAddress } from '../_shared/geo.ts';

type PI = { id: string; client_secret: string };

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

  const body = (await req.json().catch(() => ({}))) as { service_id?: string; starts_at?: string; place?: string; client_address?: string; client_address_parts?: unknown; offer_id?: string; code?: string; instant?: boolean; slots?: number; duration_min?: number; as_business?: boolean };
  const instant = body.instant === true;
  if (instant && body.code) return json({ error: 'bad_request' }, 400);
  let startsAt = instant ? new Date() : body.starts_at ? new Date(body.starts_at) : null;
  if ((!body.service_id && !body.code) || !startsAt || Number.isNaN(startsAt.getTime()) || !['online', 'sede', 'domicilio'].includes(body.place ?? '')) {
    return json({ error: 'bad_request' }, 400);
  }
  const place = body.place as 'online' | 'sede' | 'domicilio';
  if (!instant && startsAt.getTime() < Date.now()) return json({ error: 'in_the_past' }, 400);
  // a domicilio serve l'indirizzo in campi separati (via, numero, CAP, città, provincia): la distanza si controlla più sotto
  const clientAddress = place === 'domicilio' ? cleanAddress(body.client_address_parts) : null;
  if (place === 'domicilio' && !clientAddress) return json({ error: 'address_required' }, 400);

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const { data: me } = await admin.from('profiles').select('adult_confirmed_at').eq('id', user.id).maybeSingle();
  if (!me?.adult_confirmed_at) return json({ error: 'adult_required' }, 403);

  type Link = {
    id: string; service_id: string | null; price_cents: number; duration_min: number; discount_pct: number;
    days: string[]; ranges: { from: string; to: string }[]; places: string[]; extra_space_cents: number; extra_travel_cents: number; seller_id: string; starts_at: string | null;
  };
  let link: Link | null = null;
  if (body.code) {
    if (body.offer_id) return json({ error: 'bad_request' }, 400);
    const { data } = await admin
      .from('slot_links')
      .select('id, seller_id, service_id, price_cents, duration_min, discount_pct, days, ranges, places, extra_space_cents, extra_travel_cents, starts_at, expires_at, deleted_at')
      .eq('code', body.code)
      .maybeSingle();
    if (!data || data.deleted_at || !data.service_id || (data.expires_at && new Date(data.expires_at).getTime() < Date.now())) return json({ error: 'link_not_found' }, 404);
    link = data as Link;
  }

  const { data: service } = await admin
    .from('services')
    .select('id, seller_id, kind, title, price_cents, duration_min, places, active, cancel_tiers, place_id, area_id, pricing, max_consecutive, max_duration_min')
    .eq('id', link ? link.service_id! : body.service_id!)
    .maybeSingle();
  if (!service || !service.active) return json({ error: 'service_not_found' }, 404);
  if (service.kind !== 'slot') return json({ error: 'unsupported_service_kind' }, 400); // pacchetti e chiamate: funzioni a parte
  if (service.seller_id === user.id) return json({ error: 'own_service' }, 400);
  if (link && link.seller_id !== service.seller_id) return json({ error: 'link_not_found' }, 404);
  if (!(service.places as string[]).includes(place)) return json({ error: 'place_not_offered' }, 400);
  if (link && !link.places.includes(place)) return json({ error: 'place_not_offered' }, 400);

  let priceCents = service.price_cents!;
  let durationMin = service.duration_min!;
  // Più blocchi di fila (pricing 'slot') o durata scelta (pricing 'timed'): prezzo e durata li calcola sempre il server.
  const extended = service.pricing === 'timed' || (body.slots ?? 1) > 1;
  // un'offerta vale anche su un servizio a tempo (lo sconto va sulla tariffa oraria), non su più blocchi di fila.
  // "Prenota subito" vale anche a tempo e a blocchi: la durata scelta deve stare dentro la disponibilità (controllo sotto).
  if (extended && (link || (body.offer_id && service.pricing !== 'timed'))) return json({ error: 'bad_request' }, 400);
  if (service.pricing === 'timed') {
    const d = body.duration_min;
    if (!Number.isInteger(d) || d! < service.duration_min! || d! > (service.max_duration_min ?? 0)) return json({ error: 'bad_request' }, 400);
    durationMin = d!;
    priceCents = Math.round((service.price_cents! * d!) / 60);
  } else {
    const n = body.slots ?? 1;
    if (!Number.isInteger(n) || n < 1 || n > (service.max_consecutive ?? 1)) return json({ error: 'bad_request' }, 400);
    durationMin = service.duration_min! * n;
    priceCents = service.price_cents! * n;
  }
  let offerTiers: unknown = null;
  if (body.offer_id) {
    const { data: offer } = await admin
      .from('offers')
      .select('id, service_id, seller_id, price_cents, duration_min, discount_pct, validity, active, cancel_tiers')
      .eq('id', body.offer_id)
      .maybeSingle();
    if (!offer || !offer.active || offer.service_id !== service.id || offer.seller_id !== service.seller_id) {
      return json({ error: 'offer_not_found' }, 404);
    }
    if (service.pricing === 'timed') {
      // offerta a tempo: price_cents è la tariffa oraria, la durata resta quella scelta (già controllata sopra)
      priceCents = Math.round((discountedCents(offer.price_cents, offer.discount_pct) * durationMin) / 60);
    } else {
      priceCents = discountedCents(offer.price_cents, offer.discount_pct);
      durationMin = offer.duration_min;
    }
    const offerEnd = new Date(startsAt.getTime() + durationMin * 60_000);
    if (!offerApplies(offer.validity as Validity, startsAt, offerEnd)) return json({ error: 'offer_not_valid' }, 409);
    offerTiers = offer.cancel_tiers;
  }

  if (link) {
    priceCents = discountedCents(link.price_cents, link.discount_pct);
    durationMin = link.duration_min;
    if (link.starts_at) {
      // link con un solo orario preciso (anche immediato): si prenota solo quell'istante
      if (Math.abs(new Date(link.starts_at).getTime() - startsAt.getTime()) > 60_000) return json({ error: 'slot_unavailable' }, 409);
      startsAt = new Date(link.starts_at);
    } else {
      const linkEnd = new Date(startsAt.getTime() + durationMin * 60_000);
      const linkValidity: Validity = { modes: ['giorni', 'orari'], days: link.days, from: '', to: '', wdays: [], ranges: link.ranges };
      if (!offerApplies(linkValidity, startsAt, linkEnd)) return json({ error: 'slot_unavailable' }, 409);
    }
  }

  const endsAt = new Date(startsAt.getTime() + durationMin * 60_000);

  const [{ data: seller }, { data: account }, { data: policy }] = await Promise.all([
    admin.from('profiles').select(`${SELLER_PRICING_COLUMNS}, available_until, selling_blocked_at`).eq('id', service.seller_id).single(),
    admin.from('stripe_accounts').select('stripe_account_id, charges_enabled').eq('seller_id', service.seller_id).maybeSingle(),
    // fasce proprie dell'offerta, altrimenti policy predefinita del venditore (se non ne ha, vale la standard)
    admin.from('cancel_policies').select('tiers').eq('seller_id', service.seller_id).eq('is_default', true).maybeSingle(),
  ]);
  if (!account?.charges_enabled) return json({ error: 'seller_not_ready' }, 409);
  // nuove vendite sospese (documenti fiscali in ritardo): le sessioni già vendute restano valide
  if (seller?.selling_blocked_at) return json({ error: 'seller_blocked' }, 409);
  await cancelUnpaidAttempts(admin, user.id, service.seller_id, [{ start: startsAt, end: endsAt }]);
  // Disponibilità risolta (offerta → servizio → generale), giorni chiusi e occupato: il controllo vero sta nel database.
  // Un link "Invia slot" ha giorni e fasce propri e non usa questa disponibilità (resta il vincolo anti-sovrapposizione sulle prenotazioni).
  if (instant) {
    // "Disponibile ora": vale al posto dell'orario settimanale, ma serve libertà per tutta la durata più 15 minuti per pagare
    if (!seller!.available_until || new Date(seller!.available_until).getTime() <= Date.now()) return json({ error: 'not_available_now' }, 409);
    // la sessione deve finire entro la fine della disponibilità: altrimenti si sceglie una durata più breve
    if (endsAt.getTime() > new Date(seller!.available_until).getTime()) return json({ error: 'not_enough_time' }, 409);
    const guardEnd = new Date(endsAt.getTime() + 15 * 60_000);
    const { count: clashes } = await admin.from('bookings').select('id', { count: 'exact', head: true })
      .eq('seller_id', service.seller_id).eq('status', 'confirmed')
      .lt('starts_at', guardEnd.toISOString()).gt('ends_at', startsAt.toISOString());
    if ((clashes ?? 0) > 0) return json({ error: 'slot_unavailable' }, 409);
  } else if (!link) {
    const { data: covered, error: coverError } = await admin.rpc('schedule_covers', {
      p_seller: service.seller_id, p_service: service.id, p_offer: body.offer_id ?? null,
      p_start: startsAt.toISOString(), p_end: endsAt.toISOString(), p_subtract_busy: true,
    });
    if (coverError) { console.error('schedule_covers', coverError); return json({ error: 'server_error' }, 500); }
    if (!covered) return json({ error: 'slot_unavailable' }, 409);
  }

  // luogo e area li sceglie il servizio (migrazione 0063): da lì vengono costi e indirizzo
  const sedePlace = place === 'sede' ? await loadPlace(admin, service.seller_id, service.place_id) : null;
  if (place === 'sede' && !sedePlace) return json({ error: 'place_not_offered' }, 400);
  const homeArea = place === 'domicilio' ? await loadArea(admin, service.seller_id, service.area_id) : null;
  // domicilio: l'indirizzo deve stare entro il raggio scelto dal venditore (distanza in linea d'aria dal centro della sua città)
  let distanceKm: number | null = null;
  if (place === 'domicilio') {
    const area = await checkHomeArea(admin, homeArea, clientAddress!);
    if (area.status === 'not_offered') return json({ error: 'place_not_offered' }, 400);
    if (area.status === 'not_found') return json({ error: 'address_not_found' }, 422);
    if (area.status === 'out_of_area') return json({ error: 'out_of_area', distance_km: area.distance_km, radius_km: area.radius_km }, 422);
    distanceKm = area.distance_km;
  }
  // costi aggiuntivi: trasferta (area) a domicilio, spazio (luogo) nel luogo del venditore; un link «Invia slot» può avere i suoi
  const extraCents = link
    ? place === 'domicilio' ? link.extra_travel_cents : place === 'sede' ? link.extra_space_cents : 0
    : place === 'domicilio' ? homeArea!.fee_cents : place === 'sede' ? sedePlace!.fee_cents : 0;
  const info = place === 'sede' ? { ...placeInfo(sedePlace!), fee_cents: extraCents } : place === 'domicilio' ? { ...areaInfo(homeArea!), fee_cents: extraCents } : null;
  const business = await businessFor(admin, user.id, service.seller_id, body.as_business === true);
  if (business.error) return json({ error: business.error }, 409);
  const fees = bookingFees(priceCents + extraCents, seller, business.withholding);

  const { data: booking, error: bookingError } = await admin
    .from('bookings')
    .insert({
      client_id: user.id, seller_id: service.seller_id, service_id: service.id, service_title: service.title,
      starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString(), place,
      client_address: clientAddress ? formatAddress(clientAddress) : null,
      client_distance_km: distanceKm, place_info: info,
      price_cents: priceCents, extra_cents: extraCents,
      client_fee_cents: fees.clientFeeCents, seller_fee_cents: fees.sellerFeeCents,
      cancel_tiers: offerTiers ?? service.cancel_tiers ?? policy?.tiers ?? STANDARD_TIERS, source: link ? 'link' : 'app', slot_link_id: link?.id ?? null, instant,
    })
    .select('id')
    .single();
  if (bookingError) {
    // 23P01 = vincolo di esclusione: lo slot è già stato preso da qualcun altro
    return bookingError.code === '23P01' ? json({ error: 'slot_unavailable' }, 409) : json({ error: 'server_error' }, 500);
  }

  try {
    const pi = await stripeRequest<PI>('POST', '/v1/payment_intents', {
      amount: fees.totalChargeCents,
      currency: 'eur',
      application_fee_amount: fees.applicationFeeCents,
      automatic_payment_methods: { enabled: true },
      description: service.title,
      metadata: { booking_id: booking.id, payer_id: user.id, seller_id: service.seller_id },
    }, { idempotencyKey: `timeet-booking-${booking.id}`, stripeAccount: account.stripe_account_id });

    const { error: payError } = await admin.from('payments').insert({
      payer_id: user.id, seller_id: service.seller_id, stripe_account_id: account.stripe_account_id,
      stripe_payment_intent_id: pi.id, status: 'pending', amount_cents: fees.totalChargeCents,
      application_fee_cents: fees.applicationFeeCents, booking_id: booking.id,
      withholding_cents: fees.withholdingCents, ...business.fields,
    });
    if (payError) throw payError;

    return json({ booking_id: booking.id, client_secret: pi.client_secret, stripe_account: account.stripe_account_id, amount_cents: fees.totalChargeCents, withholding_cents: fees.withholdingCents });
  } catch (error) {
    // Il pagamento non è partito: libera lo slot.
    await admin.from('bookings').update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: user.id }).eq('id', booking.id);
    if (error instanceof StripeError) {
      const detail = (error.body as { error?: { code?: string; message?: string } })?.error;
      console.error('Errore Stripe', JSON.stringify(error.body));
      return json({ error: 'stripe_error', code: detail?.code ?? null, message: detail?.message ?? null }, 502);
    }
    console.error('Errore imprevisto', error);
    return json({ error: 'server_error' }, 500);
  }
});
