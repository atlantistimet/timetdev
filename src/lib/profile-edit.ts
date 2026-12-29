import { supabase } from '@/lib/supabase';
import { isReservedHandle } from '@/lib/handles';

export type MyProfile = {
  handle: string | null;
  role_title: string | null;
  trade_name: string | null;
  available_until: string | null;
  city: string | null;
  bio: string | null;
  avatar_path: string | null;
  logo_path: string | null;
  display_as: 'person' | 'business';
  first_name: string | null;
  last_name: string | null;
};

// luoghi e aree non stanno più nel profilo (migrazione 0063): vedi `seller-places.ts`
const COLUMNS = 'handle, available_until, role_title, trade_name, city, bio, avatar_path, logo_path, display_as, first_name, last_name';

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

/** «Profilo venditore» (dentro l'Area venditore): nome commerciale e professione. Luoghi e aree a domicilio: `seller-places.ts`. */
export type SellerProfileInput = {
  roleTitle: string;
  /** Vuoto se non ha un nome commerciale. */
  tradeName: string;
  /** Cosa vedono gli altri: la persona o l'attività (serve un nome commerciale). */
  displayAs: 'person' | 'business';
};

export async function saveSellerProfile(userId: string, input: SellerProfileInput): Promise<string | null> {
  if (input.displayAs === 'business' && !input.tradeName.trim()) return 'profileEdit.errors.tradeNameNeeded';
  if (input.tradeName.trim() && (input.tradeName.trim().length < 2 || input.tradeName.trim().length > 80)) return 'profileEdit.errors.tradeName';
  const { error } = await supabase
    .from('profiles')
    .update({
      role_title: orNull(input.roleTitle),
      trade_name: orNull(input.tradeName),
      display_as: input.tradeName.trim() ? input.displayAs : 'person',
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
