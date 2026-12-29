import { type Tier } from '@/lib/cancel-policy';
import { supabase } from '@/lib/supabase';

export type MyService = {
  id: string;
  title: string;
  description: string | null;
  price_cents: number;
  duration_min: number;
  active: boolean;
  cancel_tiers: Tier[] | null;
  places: Place[];
  includes: string[];
  /** Luogo di ricevimento e area a domicilio scelti dal servizio (migrazione 0063): da lì vengono indirizzo e costi. */
  place_id: string | null;
  area_id: string | null;
  /** Null = passo generale del venditore (migrazione 0055). */
  slot_step_min: number | null;
  kind: 'slot' | 'package' | 'per_minute';
  sessions: number | null;
  rate_cents_per_min: number | null;
  category_key: string | null;
  pricing?: 'slot' | 'timed' | null;
  max_consecutive?: number | null;
  max_duration_min?: number | null;
  deleted_at?: string | null;
};

export type Place = 'online' | 'sede' | 'domicilio';
export const PLACES: Place[] = ['online', 'sede', 'domicilio'];

const COLUMNS = 'id, title, description, price_cents, duration_min, active, cancel_tiers, places, includes, place_id, area_id, slot_step_min, kind, sessions, rate_cents_per_min, category_key, pricing, max_consecutive, max_duration_min, deleted_at';

/** Servizi del venditore (anche quelli in pausa). Di norma solo a slot: offerte e link non valgono per i pacchetti. */
export async function listMyServices(sellerId: string, kinds: ('slot' | 'package' | 'per_minute')[] = ['slot'], includeTimed = kinds.length > 1): Promise<{ services: MyService[]; errorKey: string | null }> {
  // offerte e link valgono solo per i servizi a blocchi: i servizi "a tempo" compaiono solo nell'elenco completo
  let query = supabase
    .from('services')
    .select(COLUMNS)
    .eq('seller_id', sellerId)
    .in('kind', kinds)
    .eq('link_only', false);
  if (!includeTimed) query = query.eq('pricing', 'slot');
  const { data, error } = await query
    .is('deleted_at', null)
    .order('created_at', { ascending: false });
  if (error) return { services: [], errorKey: 'errors.generic' };
  return { services: (data ?? []) as MyService[], errorKey: null };
}

export async function loadMyService(id: string): Promise<MyService | null> {
  const { data } = await supabase.from('services').select(COLUMNS).eq('id', id).maybeSingle();
  return (data as MyService | null) ?? null;
}

/** "20", "20,50" o "20.5" → centesimi; null se non valido. */
export function parseEuroToCents(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}

export function centsToEuroText(cents: number): string {
  return (cents / 100).toFixed(2).replace(/\.00$/, '');
}

export const MIN_PRICE_CENTS = 100;

/** Errore del database → chiave di testo: senza profilo fiscale completo non si pubblica (migrazione 0041). */
function serviceErrorKey(error: { message?: string } | null): string {
  return error?.message?.includes('fiscal_profile_required') ? 'fiscal.required' : 'errors.generic';
}

export async function saveService(input: {
  id: string | null;
  sellerId: string;
  title: string;
  description: string;
  priceCents: number;
  durationMin: number;
  active: boolean;
  cancelTiers: Tier[] | null;
  places: Place[];
  includes: string[];
  placeId: string | null;
  areaId: string | null;
  slotStepMin?: number | null;
  kind?: 'slot' | 'package' | 'per_minute';
  sessions?: number | null;
  rateCents?: number;
  categoryKey?: string | null;
  pricing?: 'slot' | 'timed';
  maxConsecutive?: number;
  maxDurationMin?: number | null;
}): Promise<{ errorKey: string | null; id: string | null }> {
  if (input.kind === 'per_minute') {
    const perMinute = {
      title: input.title.trim(), description: input.description.trim() || null, includes: input.includes, active: input.active,
      category_key: input.categoryKey ?? null, rate_cents_per_min: input.rateCents ?? null, min_minutes: 5, max_minutes: 60, places: ['online'] as Place[], price_cents: null, duration_min: null, sessions: null, cancel_tiers: null, place_id: null, area_id: null,
    };
    const { data, error } = input.id
      ? await supabase.from('services').update(perMinute).eq('id', input.id).select('id').single()
      : await supabase.from('services').insert({ ...perMinute, seller_id: input.sellerId, kind: 'per_minute' }).select('id').single();
    return error || !data ? { errorKey: serviceErrorKey(error), id: null } : { errorKey: null, id: data.id as string };
  }
  const row = {
    title: input.title.trim(),
    description: input.description.trim() || null,
    price_cents: input.priceCents,
    duration_min: input.durationMin,
    active: input.active,
    cancel_tiers: input.cancelTiers,
    places: input.places,
    includes: input.includes,
    place_id: input.places.includes('sede') ? input.placeId : null,
    area_id: input.places.includes('domicilio') ? input.areaId : null,
    slot_step_min: input.slotStepMin ?? null,
    sessions: input.kind === 'package' ? input.sessions ?? null : null,
    category_key: input.categoryKey ?? null,
    pricing: input.pricing ?? 'slot',
    max_consecutive: input.kind === 'package' || input.pricing === 'timed' ? 1 : input.maxConsecutive ?? 1,
    max_duration_min: input.pricing === 'timed' ? input.maxDurationMin ?? null : null,
  };
  const { data, error } = input.id
    ? await supabase.from('services').update(row).eq('id', input.id).select('id').single()
    : await supabase.from('services').insert({ ...row, seller_id: input.sellerId, kind: input.kind ?? 'slot' }).select('id').single();
  return error || !data ? { errorKey: serviceErrorKey(error), id: null } : { errorKey: null, id: data.id as string };
}

/** Crea al volo un servizio a slot (da offerta o da link): solo titolo, prezzo, durata e luoghi; il resto si completa dopo da "I miei servizi". */
/** Il primo luogo e la prima area del venditore: i servizi creati al volo partono da lì (si cambiano da «I miei servizi»). */
async function defaultPlaceAndArea(sellerId: string, places: Place[]): Promise<{ place_id: string | null; area_id: string | null }> {
  const [p, a] = await Promise.all([
    places.includes('sede') ? supabase.from('seller_places').select('id').eq('seller_id', sellerId).order('position').order('created_at').limit(1).maybeSingle() : Promise.resolve({ data: null }),
    places.includes('domicilio') ? supabase.from('seller_areas').select('id').eq('seller_id', sellerId).order('position').order('created_at').limit(1).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return { place_id: (p.data as { id: string } | null)?.id ?? null, area_id: (a.data as { id: string } | null)?.id ?? null };
}

export async function createQuickService(input: {
  sellerId: string;
  title: string;
  priceCents: number;
  durationMin: number;
  places: Place[];
}): Promise<{ service: MyService | null; errorKey: string | null }> {
  const defaults = await defaultPlaceAndArea(input.sellerId, input.places);
  const { data, error } = await supabase
    .from('services')
    .insert({
      ...defaults,
      seller_id: input.sellerId,
      kind: 'slot',
      title: input.title.trim(),
      price_cents: input.priceCents,
      duration_min: input.durationMin,
      places: input.places,
      active: true,
    })
    .select(COLUMNS)
    .single();
  if (error || !data) return { service: null, errorKey: serviceErrorKey(error) };
  return { service: data as unknown as MyService, errorKey: null };
}

/** Servizio "solo-link" per uno slot personalizzato creato apposta: esiste solo dentro quel link (non compare in profilo, Esplora, offerte). */
export async function createLinkOnlyService(input: {
  sellerId: string;
  title: string;
  description: string;
  priceCents: number;
  durationMin: number;
  places: Place[];
}): Promise<{ service: MyService | null; errorKey: string | null }> {
  const defaults = await defaultPlaceAndArea(input.sellerId, input.places);
  const { data, error } = await supabase
    .from('services')
    .insert({
      ...defaults,
      seller_id: input.sellerId,
      kind: 'slot',
      link_only: true,
      title: input.title.trim(),
      description: input.description.trim() || null,
      price_cents: input.priceCents,
      duration_min: input.durationMin,
      places: input.places,
      active: true,
    })
    .select(COLUMNS)
    .single();
  if (error || !data) return { service: null, errorKey: serviceErrorKey(error) };
  return { service: data as unknown as MyService, errorKey: null };
}

/** Servizi eliminati: non più prenotabili, ma le prenotazioni già fatte restano. */
export async function listPastServices(sellerId: string): Promise<MyService[]> {
  const { data } = await supabase.from('services').select(COLUMNS).eq('seller_id', sellerId).eq('link_only', false).not('deleted_at', 'is', null).order('deleted_at', { ascending: false }).limit(50);
  return (data ?? []) as MyService[];
}

export async function deleteService(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('delete_service', { p_id: id });
  return error ? 'errors.generic' : null;
}

/** Prenotazioni confermate e ancora da fare legate a un servizio, a un'offerta o a un link. */
export async function countFutureBookings(column: 'service_id' | 'offer_id' | 'slot_link_id', id: string): Promise<number> {
  const { count } = await supabase.from('bookings').select('id', { count: 'exact', head: true }).eq(column, id).eq('status', 'confirmed').gt('starts_at', new Date().toISOString());
  return count ?? 0;
}

export type MonthCounts = { services: Record<string, number>; offers: Record<string, number>; links: Record<string, number>; packages: Record<string, number> };

/** Prenotazioni e chiamate del mese, per servizio, offerta e link (e pacchetti venduti per servizio). */
export async function loadMonthCounts(sellerId: string): Promise<MonthCounts> {
  const d = new Date();
  const from = new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
  const [b, c] = await Promise.all([
    supabase.from('bookings').select('service_id, offer_id, slot_link_id, package_id').eq('seller_id', sellerId).gte('starts_at', from).in('status', ['confirmed', 'completed']).limit(1000),
    supabase.from('calls').select('service_id').eq('seller_id', sellerId).gte('started_at', from).eq('status', 'ended').limit(1000),
  ]);
  const out: MonthCounts = { services: {}, offers: {}, links: {}, packages: {} };
  const seenPackages = new Set<string>();
  for (const r of (b.data ?? []) as { service_id: string | null; offer_id: string | null; slot_link_id: string | null; package_id: string | null }[]) {
    if (r.package_id) {
      if (!seenPackages.has(r.package_id) && r.service_id) out.packages[r.service_id] = (out.packages[r.service_id] ?? 0) + 1;
      seenPackages.add(r.package_id);
    } else if (r.service_id) out.services[r.service_id] = (out.services[r.service_id] ?? 0) + 1;
    if (r.offer_id) out.offers[r.offer_id] = (out.offers[r.offer_id] ?? 0) + 1;
    if (r.slot_link_id) out.links[r.slot_link_id] = (out.links[r.slot_link_id] ?? 0) + 1;
  }
  for (const r of (c.data ?? []) as { service_id: string | null }[]) if (r.service_id) out.services[r.service_id] = (out.services[r.service_id] ?? 0) + 1;
  return out;
}
