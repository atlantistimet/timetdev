import { addressComplete } from '@/lib/address';
import { suggestAddresses, type AddressValue } from '@/lib/geo';
import { supabase } from '@/lib/supabase';

/**
 * Luoghi di ricevimento e aree a domicilio del venditore (migrazione 0063). Ogni servizio sceglie un luogo e/o un'area; da lì
 * vengono indirizzo e costi. Pubblici sono nome, via, città, costo e una posizione sfocata per la mappa; l'indirizzo completo
 * lo legge il proprietario (`my_seller_places`) e, dopo la prenotazione, chi ha prenotato (`bookings.place_info`).
 */
export type SellerPlaceRow = {
  id: string;
  name: string;
  street: string;
  number: string | null;
  postal_code: string | null;
  city: string;
  province: string | null;
  lat: number | null;
  lng: number | null;
  fee_cents: number;
};

/** Quello che vede chiunque di un luogo: niente numero civico, CAP o coordinate esatte. */
export type PublicPlace = { id: string; seller_id: string; name: string; street: string; city: string; province: string | null; map_lat: number | null; map_lng: number | null; fee_cents: number };

export type SellerAreaRow = { id: string; seller_id: string; city: string; province: string | null; lat: number; lng: number; radius_km: number; fee_cents: number };

const PUBLIC_PLACE = 'id, seller_id, name, street, city, province, map_lat, map_lng, fee_cents';
const AREA_COLUMNS = 'id, seller_id, city, province, lat, lng, radius_km, fee_cents';

/** I miei luoghi con l'indirizzo completo, e quanti servizi attivi ne usano ciascuno. */
export async function loadMyPlaces(): Promise<(SellerPlaceRow & { services: number })[]> {
  const { data } = await supabase.rpc('my_seller_places');
  const rows = (data ?? []) as SellerPlaceRow[];
  if (rows.length === 0) return [];
  const { data: used } = await supabase.from('services').select('place_id').in('place_id', rows.map((r) => r.id)).is('deleted_at', null);
  const counts: Record<string, number> = {};
  for (const u of (used ?? []) as { place_id: string }[]) counts[u.place_id] = (counts[u.place_id] ?? 0) + 1;
  return rows.map((r) => ({ ...r, services: counts[r.id] ?? 0 }));
}

export async function loadMyAreas(sellerId: string): Promise<(SellerAreaRow & { services: number })[]> {
  const { data } = await supabase.from('seller_areas').select(AREA_COLUMNS).eq('seller_id', sellerId).order('position').order('created_at');
  const rows = (data ?? []) as SellerAreaRow[];
  if (rows.length === 0) return [];
  const { data: used } = await supabase.from('services').select('area_id').in('area_id', rows.map((r) => r.id)).is('deleted_at', null);
  const counts: Record<string, number> = {};
  for (const u of (used ?? []) as { area_id: string }[]) counts[u.area_id] = (counts[u.area_id] ?? 0) + 1;
  return rows.map((r) => ({ ...r, services: counts[r.id] ?? 0 }));
}

export type PlaceInput = { id: string | null; name: string; address: AddressValue; feeCents: number };

/** Salva un luogo (nuovo o modificato). Senza coordinate le cerca da OpenStreetMap, per la mappa. Ritorna id o chiave dell'errore. */
export async function savePlace(input: PlaceInput): Promise<{ id: string | null; errorKey: string | null }> {
  if (!input.name.trim()) return { id: null, errorKey: 'places.errors.name' };
  if (!addressComplete(input.address)) return { id: null, errorKey: 'places.errors.address' };
  const a = input.address;
  let lat: number | null = null;
  let lng: number | null = null;
  const found = await suggestAddresses(`${a.street} ${a.number} ${a.postal_code} ${a.city}`.trim()).catch(() => []);
  const hit = found.find((f) => f.city.toLowerCase() === a.city.trim().toLowerCase()) ?? found[0];
  if (hit) {
    lat = hit.lat;
    lng = hit.lng;
  }
  const { data, error } = await supabase.rpc('save_seller_place', {
    p_id: input.id, p_name: input.name.trim(), p_street: a.street.trim(), p_number: a.number.trim(), p_postal_code: a.postal_code.trim(), p_city: a.city.trim(),
    p_province: a.province.trim().toUpperCase(), p_lat: lat, p_lng: lng, p_fee_cents: input.feeCents,
  });
  if (error || !data) return { id: null, errorKey: error?.message.includes('too_many_places') ? 'places.errors.tooMany' : 'errors.generic' };
  return { id: data as string, errorKey: null };
}

export async function deletePlace(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('delete_seller_place', { p_id: id });
  return error ? (error.message.includes('place_in_use') ? 'places.errors.inUse' : 'errors.generic') : null;
}

export type AreaInput = { id: string | null; sellerId: string; city: { city: string; province: string; lat: number; lng: number } | null; radiusKm: number | null; feeCents: number };

export async function saveArea(input: AreaInput): Promise<{ id: string | null; errorKey: string | null }> {
  if (!input.city) return { id: null, errorKey: 'places.errors.areaCity' };
  if (!input.radiusKm || input.radiusKm < 1 || input.radiusKm > 100) return { id: null, errorKey: 'places.errors.areaRadius' };
  const row = { city: input.city.city, province: input.city.province || null, lat: input.city.lat, lng: input.city.lng, radius_km: input.radiusKm, fee_cents: input.feeCents };
  const { data, error } = input.id
    ? await supabase.from('seller_areas').update(row).eq('id', input.id).select('id').single()
    : await supabase.from('seller_areas').insert({ ...row, seller_id: input.sellerId }).select('id').single();
  return error || !data ? { id: null, errorKey: 'errors.generic' } : { id: data.id as string, errorKey: null };
}

export async function deleteArea(id: string): Promise<string | null> {
  const { error } = await supabase.from('seller_areas').delete().eq('id', id);
  return error ? (error.message.includes('area_in_use') ? 'places.errors.inUse' : 'errors.generic') : null;
}

/** Luogo e area scelti da un servizio, come li vede chiunque (per la prenotazione e la pagina del servizio). */
export async function loadServicePlaces(service: { place_id?: string | null; area_id?: string | null }): Promise<{ place: PublicPlace | null; area: SellerAreaRow | null }> {
  const [p, a] = await Promise.all([
    service.place_id ? supabase.from('seller_places').select(PUBLIC_PLACE).eq('id', service.place_id).maybeSingle() : Promise.resolve({ data: null }),
    service.area_id ? supabase.from('seller_areas').select(AREA_COLUMNS).eq('id', service.area_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return { place: (p.data as PublicPlace | null) ?? null, area: (a.data as SellerAreaRow | null) ?? null };
}

/** Luoghi e aree di un venditore (profilo pubblico: solo nomi e città). */
export async function loadSellerPlaceNames(sellerId: string): Promise<{ places: PublicPlace[]; areas: SellerAreaRow[] }> {
  const [p, a] = await Promise.all([
    supabase.from('seller_places').select(PUBLIC_PLACE).eq('seller_id', sellerId).order('position').order('created_at'),
    supabase.from('seller_areas').select(AREA_COLUMNS).eq('seller_id', sellerId).order('position').order('created_at'),
  ]);
  return { places: (p.data ?? []) as PublicPlace[], areas: (a.data ?? []) as SellerAreaRow[] };
}

/** «Via Doni, Cesena»: quello che si mostra prima della prenotazione. */
export const publicAddress = (p: { street: string; city: string }): string => `${p.street}, ${p.city}`;

/** Luogo e area scelti da un servizio, come li vede chiunque. */
export type ServicePlaces = { place: PublicPlace | null; area: SellerAreaRow | null };
