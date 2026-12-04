// Registrazione del venditore su Stripe.
// Chiamata dall'app con la sessione dell'utente.
//  - { action: 'onboard' } (predefinita): crea (una sola volta) l'account Stripe del venditore e restituisce
//    il link alla verifica ospitata da Stripe. I link scadono dopo pochi minuti e valgono una sola visita.
//  - { action: 'refresh' }: rilegge lo stato dell'account da Stripe e lo salva (per quando il webhook tarda).
//
// Configurazione dell'account (decisa il 12 ottobre 2026, addebiti diretti), Accounts v2:
//  dashboard Express; commissioni Stripe a carico del venditore; saldi negativi a carico di Stripe;
//  verifica d'identità raccolta da Stripe; paese Italia; capability card_payments.
// Dal profilo fiscale (migrazione 0041): l'account si crea solo a profilo completo e nasce precompilato con i dati
// già dati a Timeet (nome, nascita, codice fiscale, indirizzo, telefono, partita IVA; denominazione per società ed enti).
// Il venditore su Stripe li controlla, aggiunge documento e IBAN e accetta le condizioni. Se Stripe rifiuta un campo
// precompilato, l'account si crea comunque come prima (senza precompilazione) e il venditore compila tutto su Stripe.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { syncAccountStatus } from '../_shared/account-sync.ts';
import { corsHeaders, json } from '../_shared/http.ts';
import { PREVIEW_API_VERSION, stripeRequest, stripeV2, StripeError } from '../_shared/stripe.ts';

// Express + saldi negativi a carico di Stripe è disponibile solo nella versione API di anteprima.
const V = { version: PREVIEW_API_VERSION };

type V2Account = { id: string };
type V2AccountLink = { url: string; expires_at: string };
type TaxInfo = Record<string, string | null>;
type FiscalRow = { seller_subject: string | null };

/** Telefono nel formato internazionale che Stripe vuole (+39… se manca il prefisso). */
function phoneE164(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const digits = raw.replace(/\D/g, '');
  return raw.trim().startsWith('+') ? `+${digits}` : `+39${digits}`;
}

/** Dati per `identity` dell'account Stripe v2, dal profilo fiscale. Null se non c'è il profilo. */
function identityFrom(fiscal: FiscalRow | null, t: TaxInfo | null): Record<string, unknown> | null {
  if (!fiscal?.seller_subject || !t) return null;
  const phone = phoneE164(t.phone);
  const address = {
    country: 'it',
    line1: t.address_line1 ?? undefined,
    city: t.address_city ?? undefined,
    postal_code: t.address_postal_code ?? undefined,
    state: t.address_province ?? undefined,
  };
  const vat = t.vat_number ? [{ type: 'it_vat', value: t.vat_number }] : undefined;
  if (fiscal.seller_subject === 'societa' || fiscal.seller_subject === 'associazione') {
    return {
      country: 'it',
      entity_type: fiscal.seller_subject === 'societa' ? 'company' : 'non_profit',
      business_details: { registered_name: t.legal_name ?? undefined, address, phone, ...(vat ? { id_numbers: vat } : {}) },
    };
  }
  const dob = t.birth_date ? t.birth_date.split('-').map(Number) : null;
  return {
    country: 'it',
    entity_type: 'individual',
    individual: {
      given_name: t.first_name ?? undefined,
      surname: t.last_name ?? undefined,
      ...(dob ? { date_of_birth: { year: dob[0], month: dob[1], day: dob[2] } } : {}),
      phone,
      address,
      ...(t.tax_code ? { id_numbers: [{ type: 'it_cf', value: t.tax_code }] } : {}),
    },
    ...(vat ? { business_details: { id_numbers: vat } } : {}),
  };
}

type V2AccountDefaults = { defaults?: { responsibilities?: { fees_collector?: string; losses_collector?: string } } };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'unauthorized' }, 401);

  // Chi è l'utente: lo dice il token, mai il corpo della richiesta.
  const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: 'unauthorized' }, 401);
  const user = userData.user;

  const body = (await req.json().catch(() => ({}))) as { action?: string; client?: string };
  const action = body.action ?? 'onboard';
  if (action !== 'onboard' && action !== 'refresh') return json({ error: 'bad_action' }, 400);

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  // Vendere richiede la maggiore età dichiarata (controllo lato server).
  const { data: profile } = await admin
    .from('profiles')
    .select('adult_confirmed_at, full_name, preferred_lang, handle, seller_offer')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile?.adult_confirmed_at) return json({ error: 'adult_required' }, 403);

  try {
    const { data: existing } = await admin
      .from('stripe_accounts')
      .select('stripe_account_id')
      .eq('seller_id', user.id)
      .maybeSingle();
    let accountId: string | null = existing?.stripe_account_id ?? null;

    if (action === 'refresh') {
      if (!accountId) return json({ error: 'no_account' }, 404);
      const status = await syncAccountStatus(admin, accountId);
      const defaults = await stripeV2<V2AccountDefaults>('GET', `/v2/core/accounts/${accountId}?include[0]=defaults`, undefined, V);
      return json({
        ...status,
        responsibilities: defaults.defaults?.responsibilities ?? null,
      });
    }

    if (!accountId) {
      // Prima di Stripe serve il profilo fiscale completo (la funzione esiste dalla migrazione 0041).
      const { data: complete, error: completeError } = await admin.rpc('seller_fiscal_complete', { p_seller: user.id });
      if (!completeError && complete !== true) return json({ error: 'fiscal_required' }, 409);
      const [{ data: fiscal }, { data: tax }] = await Promise.all([
        admin.from('profiles').select('seller_subject').eq('id', user.id).maybeSingle<FiscalRow>(),
        admin.from('seller_tax_info').select('*').eq('seller_id', user.id).maybeSingle<TaxInfo>(),
      ]);
      const prefill = completeError ? null : identityFrom(fiscal, tax);
      const site = profile.handle ? `${Deno.env.get('PUBLIC_PROFILE_BASE_URL') ?? 'https://timeet.world'}/${profile.handle}` : null;
      const supportPhone = prefill ? phoneE164(tax?.phone) : undefined;
      const baseBody = {
          contact_email: user.email,
          display_name: tax?.legal_name || profile.full_name || user.email,
          dashboard: 'express',
          // Dati noti a priori: Stripe non li richiede più al venditore.
          // Tipo di soggetto (persona fisica, società o ente, dal profilo fiscale), categoria "servizi personali vari"
          // (MCC 7299), contatto di assistenza.
          identity: {
            country: 'it',
            entity_type: (prefill?.entity_type as string | undefined) ?? 'individual',
          },
          configuration: {
            merchant: {
              mcc: '7299',
              support: {
                email: user.email,
                // Il profilo pubblico Timeet fa da sito del venditore (se ha già scelto un handle).
                ...(site ? { url: site } : {}),
              },
              capabilities: { card_payments: { requested: true } },
            },
          },
          defaults: {
            currency: 'eur',
            responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
            locales: [profile.preferred_lang === 'en' ? 'en-IT' : 'it-IT'],
          },
          metadata: { timeet_user_id: user.id },
      };
      let account: V2Account | null = null;
      if (prefill) {
        try {
          // con il profilo fiscale anche il telefono dell'assistenza clienti (lo stesso dato dal venditore)
          const merchant = { ...baseBody.configuration.merchant, support: { ...baseBody.configuration.merchant.support, ...(supportPhone ? { phone: supportPhone } : {}) } };
          account = await stripeV2<V2Account>(
            'POST',
            '/v2/core/accounts',
            { ...baseBody, identity: { ...baseBody.identity, ...prefill }, configuration: { merchant } },
            { idempotencyKey: `timeet-account-${user.id}-fiscal-v2`, ...V },
          );
        } catch (error) {
          if (!(error instanceof StripeError)) throw error;
          console.error('Precompilazione rifiutata da Stripe, account senza precompilazione', JSON.stringify(error.body));
        }
      }
      account ??= await stripeV2<V2Account>('POST', '/v2/core/accounts', baseBody, { idempotencyKey: `timeet-account-${user.id}`, ...V });
      accountId = account.id;
      const { error: insertError } = await admin.from('stripe_accounts').upsert(
        {
          seller_id: user.id,
          stripe_account_id: accountId,
          dashboard: 'express',
          fees_collector: 'stripe',
          losses_collector: 'stripe',
        },
        { onConflict: 'seller_id' },
      );
      if (insertError) throw insertError;

      // Sito dell'attività (il profilo pubblico Timeet) e descrizione («Cosa offri e a chi?», migrazione 0046).
      // Accounts v2 non ha questi campi alla creazione, quindi si scrivono con l'API v1 subito dopo, prima del link
      // (dopo il link Stripe non lascia più scrivere). Se Stripe rifiuta, li chiede lui al venditore.
      const businessProfile = {
        ...(site ? { url: site } : {}),
        ...(profile.seller_offer ? { product_description: profile.seller_offer } : {}),
      };
      if (Object.keys(businessProfile).length) {
        try {
          await stripeRequest('POST', `/v1/accounts/${accountId}`, { business_profile: businessProfile }, V);
        } catch (error) {
          if (!(error instanceof StripeError)) throw error;
          console.error('Sito o descrizione non accettati da Stripe, li chiederà al venditore', JSON.stringify(error.body));
        }
      }
    }
    // Account già aperti con un link di Stripe: i dati personali non si possono più scrivere (regola di Stripe,
    // provata il 3 dicembre 2026), quindi il venditore li compila su Stripe.

    // Ritorno da Stripe. Dall'app (iPhone, Android): una pagina fissa di timeet.world (`public/stripe-return.html`) che
    // riapre l'app con il link timeet://; Stripe vuole indirizzi web, e localhost sul telefono non esiste.
    // Dal web: la pagina dell'app web (ONBOARDING_*_URL solo per lo sviluppo, per esempio localhost:8081).
    const publicBase = Deno.env.get('PUBLIC_PROFILE_BASE_URL') ?? 'https://timeet.world';
    const fromApp = body.client === 'app';
    const returnUrl = fromApp
      ? `${publicBase}/stripe-return.html?to=return`
      : (Deno.env.get('ONBOARDING_RETURN_URL') ?? `${publicBase}/onboarding-return`);
    const refreshUrl = fromApp
      ? `${publicBase}/stripe-return.html?to=refresh`
      : (Deno.env.get('ONBOARDING_REFRESH_URL') ?? `${publicBase}/onboarding-refresh`);
    const link = await stripeV2<V2AccountLink>('POST', '/v2/core/account_links', {
      account: accountId,
      use_case: {
        type: 'account_onboarding',
        account_onboarding: { return_url: returnUrl, refresh_url: refreshUrl },
      },
    }, V);

    return json({ url: link.url, expires_at: link.expires_at });
  } catch (error) {
    if (error instanceof StripeError) {
      console.error('Errore Stripe', JSON.stringify(error.body));
      // Codice e messaggio di Stripe non sono segreti: utili per capire cosa manca nella configurazione.
      const detail = (error.body as { error?: { code?: string; message?: string } })?.error;
      return json({ error: 'stripe_error', code: detail?.code ?? null, message: detail?.message ?? null }, 502);
    }
    console.error('Errore imprevisto', error);
    return json({ error: 'server_error' }, 500);
  }
});
