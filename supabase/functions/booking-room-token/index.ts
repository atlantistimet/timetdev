// Ingresso nella stanza video di una sessione online prenotata (la stanza è LiveKit, come per le chiamate).
// Corpo: { booking_id }. Risposta: { url, token, room }.
// Possono entrare solo il cliente e il venditore di quella prenotazione, se la sessione è online, confermata e pagata,
// da 10 minuti prima dell'inizio fino alla fine. La prima entrata del venditore si registra (`seller_joined_at`). L'identità nella stanza è l'id dell'utente (mai dal corpo).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/http.ts';
import { livekitConfigured, livekitToken } from '../_shared/livekit.ts';

const EARLY_MS = 10 * 60_000;
const LATE_MS = 0; // dopo la fine non si entra più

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

  const body = (await req.json().catch(() => ({}))) as { booking_id?: unknown };
  const bookingId = typeof body.booking_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.booking_id) ? body.booking_id : null;
  if (!bookingId) return json({ error: 'bad_request' }, 400);

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: b } = await admin.from('bookings').select('id, client_id, seller_id, place, status, starts_at, ends_at, package_id').eq('id', bookingId).maybeSingle();
  if (!b || (b.client_id !== user.id && b.seller_id !== user.id)) return json({ error: 'not_found' }, 404);
  if (b.place !== 'online') return json({ error: 'not_online' }, 409);
  if (b.status !== 'confirmed') return json({ error: 'not_confirmed' }, 409);

  const { data: pays } = await admin.from('payments').select('status').eq(b.package_id ? 'package_id' : 'booking_id', b.package_id ?? b.id);
  if (!(pays ?? []).some((p) => p.status === 'captured')) return json({ error: 'not_paid' }, 409);

  const now = Date.now();
  const start = Date.parse(b.starts_at);
  const end = Date.parse(b.ends_at);
  if (now < start - EARLY_MS) return json({ error: 'too_early' }, 409);
  if (now > end + LATE_MS) return json({ error: 'too_late' }, 409);

  if (!livekitConfigured()) return json({ error: 'livekit_not_configured' }, 503);
  // l'entrata del venditore è l'inizio del conteggio se chiedono di interrompere la sessione (migrazione 0064): si scrive la prima volta
  if (b.seller_id === user.id) await admin.from('bookings').update({ seller_joined_at: new Date(now).toISOString() }).eq('id', b.id).is('seller_joined_at', null);
  const { data: me } = await admin.from('profiles').select('full_name').eq('id', user.id).single();
  const room = `booking-${b.id}`;
  const lk = await livekitToken({ room, identity: user.id, name: me?.full_name ?? 'Timeet', ttlSeconds: Math.max(60, Math.ceil((end + LATE_MS - now) / 1000)) });
  return json({ ...lk, room });
});
