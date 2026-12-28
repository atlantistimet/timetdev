// Indirizzo del cliente → distanza dal centro dell'area a domicilio del venditore (migrazione 0058).
// Geocodifica con Nominatim (OpenStreetMap), con ricerca strutturata (via, città, CAP) e non a testo libero:
// quella libera sceglie indirizzi di altri comuni. Regole d'uso di Nominatim: User-Agent che identifica l'app, al massimo una richiesta
// al secondo, nessun autocompletamento (i suggerimenti mentre si scrive li dà l'app con Photon). I risultati si ricordano in `geocode_cache`.
// Se il civico non esiste in OpenStreetMap ma la via sì, vale la posizione della via nel comune, con 1 km di tolleranza sul raggio.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

export type AddressParts = { street: string; number: string; postal_code: string; city: string; province: string };
type Geo = { lat: number; lng: number; precision: 'house' | 'street' };

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'Timeet/1.0 (+https://timeet.world)';
const STREET_TOLERANCE_KM = 1;
let lastCall = 0;

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function cleanAddress(raw: unknown): AddressParts | null {
  const a = raw as Partial<Record<keyof AddressParts, unknown>> | null;
  if (!a || typeof a !== 'object') return null;
  const s = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const out = { street: s(a.street, 80), number: s(a.number, 10), postal_code: s(a.postal_code, 5), city: s(a.city, 60), province: s(a.province, 2).toUpperCase() };
  if (!out.street || !out.number || !/^\d{5}$/.test(out.postal_code) || !out.city || !/^[A-Z]{2}$/.test(out.province)) return null;
  return out;
}

export const formatAddress = (a: AddressParts): string => `${a.street} ${a.number}, ${a.postal_code} ${a.city} (${a.province})`;

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

type NominatimHit = { lat: string; lon: string; address?: Record<string, string> };

async function search(params: Record<string, string>): Promise<NominatimHit[]> {
  // al massimo una richiesta al secondo
  const wait = lastCall + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  const qs = new URLSearchParams({ ...params, country: 'Italy', countrycodes: 'it', format: 'jsonv2', addressdetails: '1', limit: '15' });
  try {
    const res = await fetch(`${NOMINATIM}?${qs.toString()}`, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'it' } });
    if (!res.ok) return [];
    return (await res.json()) as NominatimHit[];
  } catch {
    return [];
  }
}

// il risultato vale solo se è nel comune scritto dal cliente
const sameCity = (hit: NominatimHit, city: string): boolean => {
  const a = hit.address ?? {};
  const want = norm(city);
  return [a.city, a.town, a.village, a.municipality, a.hamlet, a.suburb].some((c) => !!c && (norm(c) === want || norm(c).includes(want) || want.includes(norm(c))));
};

export async function geocode(admin: SupabaseClient, a: AddressParts): Promise<Geo | null> {
  const key = norm(`${a.street} ${a.number} ${a.postal_code} ${a.city} ${a.province}`);
  const { data: cached } = await admin.from('geocode_cache').select('lat, lng, precision').eq('key', key).maybeSingle();
  if (cached) return cached.lat === null ? null : { lat: cached.lat, lng: cached.lng, precision: cached.precision };

  let found: Geo | null = null;
  // Nominatim ordina per importanza e può mettere in testa vie omonime di altri comuni: si prende il primo risultato nel comune giusto
  const house = (await search({ street: `${a.number} ${a.street}`, city: a.city })).find((h) => sameCity(h, a.city));
  if (house) found = { lat: Number(house.lat), lng: Number(house.lon), precision: 'house' };
  if (!found) {
    // il civico manca in OpenStreetMap: si usa la via nel comune
    const street = (await search({ street: a.street, city: a.city })).find((h) => sameCity(h, a.city));
    if (street) found = { lat: Number(street.lat), lng: Number(street.lon), precision: 'street' };
  }
  // si ricordano anche i «non trovato», per non ripetere la richiesta a ogni tentativo
  await admin.from('geocode_cache').upsert({ key, lat: found?.lat ?? null, lng: found?.lng ?? null, precision: found?.precision ?? null });
  return found;
}

export type AreaCheck =
  | { status: 'ok'; distance_km: number; radius_km: number }
  | { status: 'out_of_area'; distance_km: number; radius_km: number }
  | { status: 'not_found' }
  | { status: 'not_offered' };

/** L'indirizzo del cliente è dentro l'area a domicilio del venditore? */
export async function checkHomeArea(admin: SupabaseClient, sellerId: string, address: AddressParts): Promise<AreaCheck> {
  const { data: s } = await admin.from('profiles').select('does_home_visits, service_lat, service_lng, service_radius_km').eq('id', sellerId).maybeSingle();
  if (!s?.does_home_visits || s.service_lat === null || s.service_lng === null || !s.service_radius_km) return { status: 'not_offered' };
  const geo = await geocode(admin, address);
  if (!geo) return { status: 'not_found' };
  const km = Math.round(distanceKm({ lat: s.service_lat, lng: s.service_lng }, geo) * 10) / 10;
  const limit = s.service_radius_km + (geo.precision === 'street' ? STREET_TOLERANCE_KM : 0);
  return km <= limit ? { status: 'ok', distance_km: km, radius_km: s.service_radius_km } : { status: 'out_of_area', distance_km: km, radius_km: s.service_radius_km };
}
