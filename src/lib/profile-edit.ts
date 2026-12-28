import { supabase } from '@/lib/supabase';
import { parseEuroToCents } from '@/lib/my-services';
import { isReservedHandle } from '@/lib/handles';
import { addressComplete, formatAddress } from '@/lib/address';
import type { AddressValue } from '@/lib/geo';

export type MyProfile = {
  handle: string | null;
  role_title: string | null;
  trade_name: string | null;
  available_until: string | null;
  city: string | null;
  bio: string | null;
  place_type: string | null;
  place_address: string | null;
  service_area: string | null;
  travel_fee_cents: number;
  space_fee_cents: number;
  avatar_path: string | null;
  logo_path: string | null;
  display_as: 'person' | 'business';
  first_name: string | null;
  last_name: string | null;
  receives_at_place: boolean;
  does_home_visits: boolean;
  place_street: string | null;
  place_number: string | null;
  place_postal_code: string | null;
  place_city: string | null;
  place_province: string | null;
  service_city: string | null;
  service_province: string | null;
  service_lat: number | null;
  service_lng: number | null;
  service_radius_km: number | null;
};

const COLUMNS = 'handle, available_until, role_title, trade_name, city, bio, place_type, place_address, service_area, travel_fee_cents, space_fee_cents, avatar_path, logo_path, display_as, first_name, last_name, receives_at_place, does_home_visits, place_street, place_number, place_postal_code, place_city, place_province, service_city, service_province, service_lat, service_lng, service_radius_km';

export const HANDLE_RE = /^[a-z0-9_.]{3,30}$/;

export async function loadMyProfile(userId: string): Promise<MyProfile | null> {
  const { data } = await supabase.from('profiles').select(COLUMNS).eq('id', userId).maybeSingle();
  return (data as MyProfile | null) ?? null;
}

/** «Profilo» della persona (dal tab Profilo): nome, nome utente, città, bio. Il link ha la sua funzione (`saveProfileLink`). */
export type ProfileInput = { firstName: string; lastName: string; handle: string; city: string; bio: string };

const orNull = (v: string) => (v.trim() ? v.trim() : null);

/** Restituisce la chiave di traduzione dell'errore o null. */
export async function saveMyProfile(userId: string, input: ProfileInput): Promise<string | null> {
  const handle = input.handle.trim().toLowerCase();
  const first = input.firstName.trim().replace(/\s+/g, ' ');
  const last = input.lastName.trim().replace(/\s+/g, ' ');
  if (!first || !last) return 'profileEdit.errors.name';
  if (handle && !HANDLE_RE.test(handle)) return 'profileEdit.errors.handle';
  if (handle && isReservedHandle(handle)) return 'profileEdit.errors.handleReserved';
  const { error } = await supabase
    .from('profiles')
    .update({ full_name: `${first} ${last}`, first_name: first, last_name: last, handle: handle || null, city: orNull(input.city), bio: orNull(input.bio) })
    .eq('id', userId);
  if (error) return error.code === '23505' ? 'profileEdit.errors.handleTaken' : error.code === '23514' && error.message.includes('handle') ? 'profileEdit.errors.handleReserved' : 'errors.generic';
  return null;
}

/** «Profilo venditore» (dentro l'Area venditore): nome commerciale, professione, luogo e area a domicilio con i relativi costi. */
export type SellerProfileInput = {
  roleTitle: string;
  /** Vuoto se non ha un nome commerciale. */
  tradeName: string;
  /** Cosa vedono gli altri: la persona o l'attività (serve un nome commerciale). */
  displayAs: 'person' | 'business';
  receivesAtPlace: boolean;
  placeType: string;
  place: AddressValue;
  /** Sovrapprezzo per i servizi resi nel proprio luogo, in euro scritti dall'utente. */
  spaceFee: string;
  homeVisits: boolean;
  /** Comune di riferimento dell'area a domicilio (scelto dall'elenco). */
  serviceCity: { city: string; province: string; lat: number; lng: number } | null;
  radiusKm: number | null;
  travelFee: string;
};

export async function saveSellerProfile(userId: string, input: SellerProfileInput): Promise<string | null> {
  if (input.displayAs === 'business' && !input.tradeName.trim()) return 'profileEdit.errors.tradeNameNeeded';
  if (input.tradeName.trim() && (input.tradeName.trim().length < 2 || input.tradeName.trim().length > 80)) return 'profileEdit.errors.tradeName';
  const travel = input.travelFee.trim() ? parseEuroToCents(input.travelFee) : 0;
  if (travel === null || travel > 100_000) return 'profileEdit.errors.travel';
  const space = input.spaceFee.trim() ? parseEuroToCents(input.spaceFee) : 0;
  if (space === null || space > 100_000) return 'profileEdit.errors.space';
  if (input.receivesAtPlace && !addressComplete(input.place)) return 'profileEdit.errors.placeAddress';
  if (input.homeVisits && (!input.serviceCity || !input.radiusKm)) return 'profileEdit.errors.homeArea';
  const p = input.place;
  const { error } = await supabase
    .from('profiles')
    .update({
      role_title: orNull(input.roleTitle),
      trade_name: orNull(input.tradeName),
      display_as: input.tradeName.trim() ? input.displayAs : 'person',
      receives_at_place: input.receivesAtPlace,
      place_type: input.receivesAtPlace ? orNull(input.placeType) : null,
      place_street: input.receivesAtPlace ? p.street.trim() : null,
      place_number: input.receivesAtPlace ? p.number.trim() : null,
      place_postal_code: input.receivesAtPlace ? p.postal_code.trim() : null,
      place_city: input.receivesAtPlace ? p.city.trim() : null,
      place_province: input.receivesAtPlace ? p.province.trim().toUpperCase() : null,
      // il testo composto lo leggono le schermate che mostrano l'indirizzo
      place_address: input.receivesAtPlace ? formatAddress(p) : null,
      does_home_visits: input.homeVisits,
      service_city: input.homeVisits ? input.serviceCity?.city ?? null : null,
      service_province: input.homeVisits ? input.serviceCity?.province ?? null : null,
      service_lat: input.homeVisits ? input.serviceCity?.lat ?? null : null,
      service_lng: input.homeVisits ? input.serviceCity?.lng ?? null : null,
      service_radius_km: input.homeVisits ? input.radiusKm : null,
      service_area: input.homeVisits && input.serviceCity ? `${input.serviceCity.city} (${input.radiusKm} km)` : null,
      travel_fee_cents: travel,
      space_fee_cents: space,
    })
    .eq('id', userId);
  if (error) return error.message.includes('profiles_business_needs_trade_name') ? 'profileEdit.errors.tradeNameNeeded' : 'errors.generic';
  return null;
}

export type MyStats = { hours: number; people: number; moments: number; services: number };

/** Numeri del proprio profilo: ore condivise e persone (sessioni concluse), momenti pubblicati, servizi attivi. */
export async function loadMyStats(userId: string): Promise<MyStats> {
  const [b, p, s] = await Promise.all([
    supabase.from('bookings').select('client_id, starts_at, ends_at').eq('seller_id', userId).eq('status', 'completed').limit(1000),
    supabase.from('posts').select('id', { count: 'exact', head: true }).eq('author_id', userId),
    supabase.from('services').select('id', { count: 'exact', head: true }).eq('seller_id', userId).eq('link_only', false).is('deleted_at', null),
  ]);
  const rows = (b.data ?? []) as { client_id: string; starts_at: string; ends_at: string }[];
  const minutes = rows.reduce((sum, r) => sum + Math.max(0, (new Date(r.ends_at).getTime() - new Date(r.starts_at).getTime()) / 60000), 0);
  return { hours: Math.round(minutes / 6) / 10, people: new Set(rows.map((r) => r.client_id)).size, moments: p.count ?? 0, services: s.count ?? 0 };
}
