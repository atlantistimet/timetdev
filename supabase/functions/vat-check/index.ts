// Dati dell'attività del cliente (migrazione 0051). La partita IVA si verifica, non si autodichiara:
// controllo formale (11 cifre con cifra di controllo) più il registro europeo VIES, che dà anche il nome.
// Corpo: { action, ... }
//  - lookup      { vat_number }                              → { name, address }
//  - save        { vat_number, sdi_code?, pec?, name? }      → { ok: true }  (`name` serve solo se il registro non lo dà)
//  - set_default { use: boolean }                            → { ok: true }  l'ultima scelta: azienda o privato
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

type Lookup = { ok: true; name: string | null; address: string | null } | { ok: false; error: 'vat_not_found' | 'vat_unavailable' };

async function vies(vat: string): Promise<Lookup> {
  try {
    const res = await fetch(`https://ec.europa.eu/taxation_customs/vies/rest-api/ms/IT/vat/${vat}`, { signal: AbortSignal.timeout(12_000) });
    const body = (await res.json()) as { isValid?: boolean; userError?: string; name?: string; address?: string };
    // «VALID» e «INVALID» sono risposte del registro; il resto (servizio nazionale occupato o fermo) no
    if (!res.ok || (body.userError !== 'VALID' && body.userError !== 'INVALID')) return { ok: false, error: 'vat_unavailable' };
    if (!body.isValid) return { ok: false, error: 'vat_not_found' };
    const clean = (s?: string) => (s && s.trim() !== '---' ? s.replace(/\s+/g, ' ').trim() : null);
    return { ok: true, name: clean(body.name), address: clean(body.address) };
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

  const body = (await req.json().catch(() => ({}))) as { action?: string; vat_number?: string; sdi_code?: string; pec?: string; name?: string; use?: boolean };

  if (body.action === 'set_default') {
    const { error } = await admin.from('client_billing_profiles').update({ use_by_default: body.use === true }).eq('user_id', userId);
    return error ? json({ error: 'server_error' }, 500) : json({ ok: true });
  }
  if (body.action !== 'lookup' && body.action !== 'save') return json({ error: 'bad_request' }, 400);

  const vat = (body.vat_number ?? '').replace(/\s/g, '').replace(/^IT/i, '');
  if (!validItalianVat(vat)) return json({ error: 'vat_invalid' }, 400);

  const sdi = (body.sdi_code ?? '').trim().toUpperCase() || null;
  const pec = (body.pec ?? '').trim().toLowerCase() || null;
  if (body.action === 'save') {
    if ((sdi && !/^[A-Z0-9]{7}$/.test(sdi)) || (pec && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(pec))) return json({ error: 'sdi_invalid' }, 400);
    if (!sdi && !pec) return json({ error: 'sdi_required' }, 400);
  }

  const found = await vies(vat);
  if (!found.ok) return json({ error: found.error }, found.error === 'vat_not_found' ? 404 : 503);
  if (body.action === 'lookup') return json({ name: found.name, address: found.address });

  const name = found.name ?? ((body.name ?? '').trim().slice(0, 200) || null);
  if (!name) return json({ error: 'name_required' }, 400);
  const now = new Date().toISOString();
  const { error } = await admin.from('client_billing_profiles').upsert({
    user_id: userId, billing_name: name, vat_number: vat, billing_address: found.address, sdi_code: sdi, pec,
    vat_checked_at: now, use_by_default: true, updated_at: now,
  });
  if (error) { console.error('vat-check save', error); return json({ error: 'server_error' }, 500); }
  return json({ ok: true });
});
