// Dati del cliente per il documento (migrazione 0051). La partita IVA di una società si verifica, non si autodichiara:
// controllo formale (11 cifre con cifra di controllo) più il registro europeo VIES, che dà anche il nome.
// Corpo: { action, ... }
//  - lookup      { vat_number }                  → { name }
//  - save        { kind: 'societa' | 'privato', name, email, tax_code, street, postal_code, city, province, sdi_code?, pec?,
//                  vat_number? e tax_regime? (società: 'ordinario' | 'forfettario'), doc_request? (privato: 'fattura' | 'ricevuta') } → { ok: true }
//  - set_default { kind, use: boolean }          → { ok: true }  l'ultima scelta
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/http.ts';

function validItalianVat(v: string): boolean {
  if (!/^\d{11}$/.test(v) || v === '00000000000') return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(v[i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return (10 - (sum % 10)) % 10 === Number(v[10]);
}

type Lookup = { ok: true; name: string | null } | { ok: false; error: 'vat_not_found' | 'vat_unavailable' };

async function vies(vat: string): Promise<Lookup> {
  try {
    const res = await fetch(`https://ec.europa.eu/taxation_customs/vies/rest-api/ms/IT/vat/${vat}`, { signal: AbortSignal.timeout(12_000) });
    const body = (await res.json()) as { isValid?: boolean; userError?: string; name?: string };
    // «VALID» e «INVALID» sono risposte del registro; il resto (servizio nazionale occupato o fermo) no
    if (!res.ok || (body.userError !== 'VALID' && body.userError !== 'INVALID')) return { ok: false, error: 'vat_unavailable' };
    if (!body.isValid) return { ok: false, error: 'vat_not_found' };
    const clean = (s?: string) => (s && s.trim() !== '---' ? s.replace(/\s+/g, ' ').trim() : null);
    return { ok: true, name: clean(body.name) };
  } catch (error) {
    console.error('VIES', error);
    return { ok: false, error: 'vat_unavailable' };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'unauthorized' }, 401);
  const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: 'unauthorized' }, 401);
  const userId = userData.user.id;
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const body = (await req.json().catch(() => ({}))) as {
    action?: string; kind?: string; use?: boolean; vat_number?: string; sdi_code?: string; pec?: string; name?: string; email?: string;
    tax_code?: string; street?: string; postal_code?: string; city?: string; province?: string; doc_request?: string; tax_regime?: string;
  };
  const text = (v: string | undefined, max = 200) => (v ?? '').trim().slice(0, max);
  const kind = body.kind === 'privato' ? 'privato' : 'societa';

  if (body.action === 'set_default') {
    const { error } = await admin.from('client_billing_profiles').update({ use_by_default: body.use === true }).eq('user_id', userId).eq('kind', kind);
    return error ? json({ error: 'server_error' }, 500) : json({ ok: true });
  }
  if (body.action !== 'lookup' && body.action !== 'save') return json({ error: 'bad_request' }, 400);

  const vat = (body.vat_number ?? '').replace(/\s/g, '').replace(/^IT/i, '');
  const needsVat = body.action === 'lookup' || kind === 'societa';
  if (needsVat && !validItalianVat(vat)) return json({ error: 'vat_invalid' }, 400);

  if (body.action === 'lookup') {
    const found = await vies(vat);
    if (!found.ok) return json({ error: found.error }, found.error === 'vat_not_found' ? 404 : 503);
    return json({ name: found.name });
  }

  let name = text(body.name);
  const email = text(body.email).toLowerCase();
  const taxCode = text(body.tax_code, 16).toUpperCase();
  const street = text(body.street);
  const postalCode = text(body.postal_code, 5);
  const city = text(body.city, 100);
  const province = text(body.province, 2).toUpperCase();
  const sdi = text(body.sdi_code, 7).toUpperCase() || null;
  const pec = text(body.pec).toLowerCase() || null;
  if (!(kind === 'privato' ? /^[A-Z0-9]{16}$/ : /^([0-9]{11}|[A-Z0-9]{16})$/).test(taxCode)) return json({ error: 'tax_code_invalid' }, 400);
  if (!street || !city || !/^\d{5}$/.test(postalCode) || !/^[A-Z]{2}$/.test(province)) return json({ error: 'address_invalid' }, 400);
  if ((sdi && !/^[A-Z0-9]{7}$/.test(sdi)) || (pec && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(pec))) return json({ error: 'sdi_invalid' }, 400);
  if (kind === 'societa' && !sdi && !pec) return json({ error: 'sdi_required' }, 400);

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'email_invalid' }, 400);

  const regime = kind === 'societa' && (body.tax_regime === 'ordinario' || body.tax_regime === 'forfettario') ? body.tax_regime : null;
  if (kind === 'societa' && !regime) return json({ error: 'regime_required' }, 400);

  const now = new Date().toISOString();
  let checkedAt: string | null = null;
  if (kind === 'societa') {
    const found = await vies(vat);
    if (!found.ok) return json({ error: found.error }, found.error === 'vat_not_found' ? 404 : 503);
    name = found.name ?? name; // il nome del registro vale più di quello scritto
    checkedAt = now;
  }
  if (!name) return json({ error: 'name_required' }, 400);
  const { error } = await admin.from('client_billing_profiles').upsert({
    user_id: userId, kind, billing_name: name, email, tax_code: taxCode, vat_number: kind === 'societa' ? vat : null,
    street, postal_code: postalCode, city, province, sdi_code: sdi, pec,
    doc_request: kind === 'privato' && body.doc_request === 'ricevuta' ? 'ricevuta' : 'fattura',
    vat_checked_at: checkedAt, tax_regime: regime, use_by_default: true, updated_at: now,
  }, { onConflict: 'user_id,kind' });
  if (error) { console.error('vat-check save', error); return json({ error: 'server_error' }, 500); }
  return json({ ok: true });
});
