// Controlla se un indirizzo è dentro l'area a domicilio di un venditore, prima di prenotare.
// Corpo: { seller_id, area_id, address: { street, number, postal_code, city, province } }  (area_id = l'area a domicilio del servizio, 0063)
// Risposta: { status: 'ok' | 'out_of_area' | 'not_found' | 'not_offered', distance_km?, radius_km? }
// Il controllo vero lo rifanno create-booking-payment e create-package-payment: questa serve a mostrarlo prima di pagare.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/http.ts';
import { checkHomeArea, cleanAddress, loadArea } from '../_shared/geo.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'unauthorized' }, 401);
  const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: 'unauthorized' }, 401);

  const body = (await req.json().catch(() => ({}))) as { seller_id?: string; area_id?: string; address?: unknown };
  const address = cleanAddress(body.address);
  if (!body.seller_id || !body.area_id || !address) return json({ error: 'bad_request' }, 400);
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  return json(await checkHomeArea(admin, await loadArea(admin, body.seller_id, body.area_id), address));
});
