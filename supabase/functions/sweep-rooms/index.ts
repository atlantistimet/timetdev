// Chiusura delle stanze video a fine tempo (pg_cron, ogni minuto): se nessuno ha aggiunto tempo, alla fine prenotata
// la stanza si chiude per tutti. Vale per le sessioni online prenotate (stanza `booking-<id>`, fine = `bookings.ends_at`,
// che se la sessione viene prolungata si sposta in avanti) e per le chiamate al minuto concluse (stanza `livekit_room`).
// Si riprova per 5 minuti dalla fine, per non perdere la chiusura se un giro salta; chiudere una stanza già chiusa è innocuo.
// Protetta dal segreto `CRON_SECRET` (header `x-cron-secret`).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { json } from '../_shared/http.ts';
import { livekitConfigured, livekitDeleteRoom } from '../_shared/livekit.ts';

const RETRY_WINDOW_MS = 5 * 60_000;

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) return json({ error: 'unauthorized' }, 401);
  if (!livekitConfigured()) return json({ closed: 0, skipped: 'livekit_not_configured' });
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const now = Date.now();
  const since = new Date(now - RETRY_WINDOW_MS).toISOString();

  const rooms: string[] = [];
  const { data: bookings } = await admin.from('bookings').select('id').eq('place', 'online').in('status', ['confirmed', 'completed'])
    .lte('ends_at', new Date(now).toISOString()).gt('ends_at', since).limit(200);
  for (const b of bookings ?? []) rooms.push(`booking-${b.id}`);
  const { data: calls } = await admin.from('calls').select('id, livekit_room').eq('status', 'ended').gt('ended_at', since).limit(200);
  for (const c of calls ?? []) rooms.push((c.livekit_room as string | null) ?? `call-${c.id}`);

  let closed = 0;
  for (const room of rooms) {
    try { if (await livekitDeleteRoom(room)) closed++; } catch (error) { console.error('Chiusura stanza fallita', room, error); }
  }
  return json({ checked: rooms.length, closed });
});
