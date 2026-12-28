import { FunctionsHttpError } from '@supabase/supabase-js';
import { type Tier } from '@/lib/cancel-policy';
import { type Place } from '@/lib/my-services';
import { loadWindows } from '@/lib/availability';
import { DEFAULT_SLOT_STEP, startsInWindows } from '@/lib/slots';
import { romeToDate } from '@/lib/time';
import type { AddressValue } from '@/lib/geo';
import { identityOf } from '@/lib/identity';
import { supabase } from '@/lib/supabase';

export type SlotService = {
  id: string;
  seller_id: string;
  title: string;
  description: string | null;
  price_cents: number;
  duration_min: number;
  places: Place[];
  includes: string[];
  /** Null = usa il costo del profilo del venditore (migrazione 0054). */
  space_fee_cents: number | null;
  travel_fee_cents: number | null;
  cancel_tiers: Tier[] | null;
  kind: 'slot' | 'package' | 'per_minute';
  sessions: number | null;
  rate_cents_per_min: number | null;
  /** 'slot' = blocchi fissi; 'timed' = a tempo (duration_min = minimo, max_duration_min = massimo, price_cents = prezzo all'ora). */
  pricing?: 'slot' | 'timed' | null;
  max_consecutive?: number | null;
  max_duration_min?: number | null;
};

export type SellerPlace = {
  place_type: string | null;
  place_address: string | null;
  service_area: string | null;
  travel_fee_cents: number;
  space_fee_cents: number;
  /** Le risposte «Sì/No» del Profilo venditore (migrazione 0058): se No, quel luogo non si può scegliere. */
  receives_at_place: boolean;
  does_home_visits: boolean;
  service_city: string | null;
  service_radius_km: number | null;
};

export type OpenSlot = { id: string; starts_at: string; ends_at: string };

export type PaymentIntentInfo = {
  booking_id: string;
  client_secret: string;
  stripe_account: string;
  amount_cents: number;
  withholding_cents?: number;
};

const SERVICE_COLUMNS = 'id, seller_id, title, description, price_cents, duration_min, places, includes, space_fee_cents, travel_fee_cents, cancel_tiers, kind, sessions, rate_cents_per_min, pricing, max_consecutive, max_duration_min';

export const isTimed = (s: { pricing?: string | null }) => s.pricing === 'timed';

/** Prezzo di un servizio per un dato numero di blocchi (slot) o minuti (a tempo). */
export const priceFor = (s: SlotService, units: number): number => (isTimed(s) ? Math.round((s.price_cents * units) / 60) : s.price_cents * units);

/** Durate scelte dal cliente per un servizio a tempo: dal minimo al massimo a passi di 15'. */
export function timedOptions(s: SlotService): number[] {
  const min = s.duration_min;
  const max = s.max_duration_min ?? min;
  const out: number[] = [];
  for (let d = min; d < max; d += 15) out.push(d);
  out.push(max);
  return out;
}

/** «Prenota subito»: minuti che restano a un venditore «Disponibile ora» (0 se non lo è). */
export function minutesLeftNow(availableUntil: string | null | undefined, nowMs: number): number {
  if (!availableUntil) return 0;
  return Math.max(0, Math.floor((new Date(availableUntil).getTime() - nowMs) / 60_000));
}

/** Si può prenotare subito un servizio di questa durata minima: deve finire entro la disponibilità (stessa regola del server). */
export const fitsNow = (availableUntil: string | null | undefined, nowMs: number, minutes: number): boolean =>
  minutes > 0 && minutesLeftNow(availableUntil, nowMs) >= minutes;

export async function loadSellerPlace(sellerId: string): Promise<SellerPlace> {
  const { data } = await supabase.from('profiles').select('place_type, place_address, service_area, travel_fee_cents, space_fee_cents, receives_at_place, does_home_visits, service_city, service_radius_km').eq('id', sellerId).maybeSingle();
  return (data as SellerPlace | null) ?? { place_type: null, place_address: null, service_area: null, travel_fee_cents: 0, space_fee_cents: 0, receives_at_place: false, does_home_visits: false, service_city: null, service_radius_km: null };
}

/** Costo aggiuntivo della trasferta e della sede: quello del servizio, se c'è, altrimenti quello del profilo. */
export const travelFeeFor = (s: Pick<SlotService, 'travel_fee_cents'>, p: Pick<SellerPlace, 'travel_fee_cents'>): number => s.travel_fee_cents ?? p.travel_fee_cents;
export const spaceFeeFor = (s: Pick<SlotService, 'space_fee_cents'>, p: Pick<SellerPlace, 'space_fee_cents'>): number => s.space_fee_cents ?? p.space_fee_cents;

/** Servizi a slot attivi di altri venditori. */
export async function listSlotServices(userId: string): Promise<{ services: SlotService[]; errorKey: string | null }> {
  const { data, error } = await supabase
    .from('services')
    .select(SERVICE_COLUMNS)
    .in('kind', ['slot', 'package'])
    .eq('active', true)
    .eq('link_only', false)
    .neq('seller_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return { services: [], errorKey: 'errors.generic' };
  return { services: (data ?? []) as SlotService[], errorKey: null };
}

/** Servizi a slot attivi di un venditore, per il suo profilo pubblico. */
export async function listSellerServices(sellerId: string): Promise<SlotService[]> {
  const { data } = await supabase.from('services').select(SERVICE_COLUMNS).eq('seller_id', sellerId).in('kind', ['slot', 'package', 'per_minute']).eq('active', true).eq('link_only', false).order('position').order('created_at');
  return (data ?? []) as SlotService[];
}

export async function loadSlotService(id: string): Promise<SlotService | null> {
  const { data } = await supabase.from('services').select(SERVICE_COLUMNS).eq('id', id).in('kind', ['slot', 'package', 'per_minute']).maybeSingle();
  return (data as SlotService | null) ?? null;
}

/** Il servizio di uno slot personalizzato, letto dal codice del link (anche se è "solo-link"). */
export async function loadLinkService(code: string): Promise<SlotService | null> {
  const { data } = await supabase.rpc('link_service', { p_code: code });
  const row = ((data ?? []) as SlotService[])[0];
  return row ?? null;
}

/** Ogni quanti minuti partono gli orari prenotabili del venditore (migrazione 0053). */
export async function loadSlotStep(sellerId: string): Promise<number> {
  const { data } = await supabase.from('profiles').select('slot_step_min').eq('id', sellerId).maybeSingle();
  return Number((data as { slot_step_min?: number } | null)?.slot_step_min ?? DEFAULT_SLOT_STEP);
}

/** Passo degli orari di un servizio: il suo, se l'ha scelto, altrimenti quello generale del venditore (migrazione 0055). */
export async function loadServiceStep(sellerId: string, serviceId: string | null): Promise<number> {
  if (serviceId) {
    const { data } = await supabase.from('services').select('slot_step_min').eq('id', serviceId).maybeSingle();
    const own = (data as { slot_step_min?: number | null } | null)?.slot_step_min;
    if (own) return Number(own);
  }
  return loadSlotStep(sellerId);
}

export type AreaStatus = { status: 'ok' | 'out_of_area'; distance_km: number; radius_km: number } | { status: 'not_found' | 'not_offered' };

/** L'indirizzo è dentro l'area a domicilio del venditore? La verifica sta sul server (OpenStreetMap); qui si chiede solo il verdetto. */
export async function checkHomeArea(sellerId: string, address: AddressValue): Promise<AreaStatus | null> {
  const { data, error } = await supabase.functions.invoke<AreaStatus>('check-address', { body: { seller_id: sellerId, address } });
  return error || !data ? null : data;
}

/** Orari prenotabili nei prossimi 30 giorni: la disponibilità risolta (offerta → servizio → generale) è calcolata dal database. */
export async function loadOpenSlots(sellerId: string, serviceId: string, offerId: string | null, durationMin: number): Promise<OpenSlot[]> {
  const now = Date.now();
  const [windows, step] = await Promise.all([loadWindows(sellerId, serviceId, offerId, now, now + 30 * 86_400_000), loadServiceStep(sellerId, serviceId)]);
  return toSlots(startsInWindows(windows, durationMin, now, step), durationMin);
}

/** Link "Slot singolo" con giorni e fasce propri: non usa la disponibilità, ma toglie gli orari già occupati. */
export async function loadLinkSlots(sellerId: string, days: string[], ranges: { from: string; to: string }[], durationMin: number, serviceId: string | null = null): Promise<OpenSlot[]> {
  const now = Date.now();
  const mine = days.flatMap((day) => ranges.map((r) => ({ from: romeToDate(day, r.from).getTime(), to: romeToDate(day, r.to).getTime() }))).filter((w) => w.to > now && w.to > w.from);
  if (mine.length === 0) return [];
  const from = Math.min(...mine.map((w) => w.from));
  const to = Math.max(...mine.map((w) => w.to));
  const { data } = await supabase.rpc('seller_busy', { p_seller: sellerId, p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString() });
  const busy = ((data ?? []) as { starts_at: string; ends_at: string }[]).map((r) => ({ from: Date.parse(r.starts_at), to: Date.parse(r.ends_at) }));
  const free = mine.flatMap((w) => busy.reduce<{ from: number; to: number }[]>((parts, b) => parts.flatMap((p) => (b.to <= p.from || b.from >= p.to ? [p] : [{ from: p.from, to: Math.max(p.from, b.from) }, { from: Math.min(p.to, b.to), to: p.to }].filter((x) => x.to > x.from))), [w]));
  return toSlots(startsInWindows(free, durationMin, now, await loadServiceStep(sellerId, serviceId)), durationMin);
}

const toSlots = (starts: number[], durationMin: number): OpenSlot[] =>
  starts.slice(0, 2000).map((ms) => ({ id: String(ms), starts_at: new Date(ms).toISOString(), ends_at: new Date(ms + durationMin * 60_000).toISOString() }));

/** Link a orario preciso: l'unico slot, se è nel futuro e il venditore non è già occupato. */
export async function loadExactSlot(sellerId: string, startsAt: string, durationMin: number): Promise<OpenSlot[]> {
  const start = new Date(startsAt).getTime();
  const end = start + durationMin * 60_000;
  if (start <= Date.now()) return [];
  const { data } = await supabase.rpc('seller_busy', { p_seller: sellerId, p_from: new Date(start).toISOString(), p_to: new Date(end).toISOString() });
  if (((data ?? []) as unknown[]).length > 0) return [];
  return [{ id: String(start), starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString() }];
}

const KNOWN_ERRORS = [
  'address_not_found',
  'out_of_area',
  'adult_required',
  'business_data_required',
  'business_blocked',
  'slot_unavailable',
  'not_available_now',
  'seller_not_ready',
  'service_not_found',
  'own_service',
  'in_the_past',
  'place_not_offered',
  'address_required',
  'unsupported_service_kind',
  'offer_not_valid',
  'offer_not_found',
  'link_not_found',
  'wrong_session_count',
];

/** Prenota lo slot e prepara il pagamento sull'account del venditore. */
export async function createBookingPayment(input: {
  serviceId?: string;
  code?: string;
  startsAt: string;
  place: 'online' | 'sede' | 'domicilio';
  clientAddress?: AddressValue;
  offerId?: string;
  instant?: boolean;
  slots?: number;
  durationMin?: number;
  asBusiness?: boolean;
}): Promise<{ payment: PaymentIntentInfo | null; errorKey: string | null }> {
  const { data, error } = await supabase.functions.invoke<PaymentIntentInfo>('create-booking-payment', {
    body: { service_id: input.serviceId, code: input.code, starts_at: input.startsAt, place: input.place, client_address_parts: input.clientAddress, offer_id: input.offerId, instant: input.instant, slots: input.slots, duration_min: input.durationMin, as_business: input.asBusiness },
  });
  if (!error && data) return { payment: data, errorKey: null };
  if (error instanceof FunctionsHttpError) {
    const body = (await error.context.json().catch(() => null)) as { error?: string } | null;
    if (body?.error && KNOWN_ERRORS.includes(body.error)) return { payment: null, errorKey: `book.errors.${body.error}` };
  }
  return { payment: null, errorKey: 'errors.generic' };
}

/** Compra un pacchetto: tutte le sessioni scelte, un solo pagamento. */
export async function createPackagePayment(input: {
  serviceId: string;
  startsAt: string[];
  place: 'online' | 'sede' | 'domicilio';
  clientAddress?: AddressValue;
  asBusiness?: boolean;
}): Promise<{ payment: { client_secret: string; stripe_account: string; amount_cents: number; withholding_cents?: number } | null; errorKey: string | null }> {
  const { data, error } = await supabase.functions.invoke<{ client_secret: string; stripe_account: string; amount_cents: number; withholding_cents?: number }>('create-package-payment', {
    body: { service_id: input.serviceId, starts_at: input.startsAt, place: input.place, client_address_parts: input.clientAddress, as_business: input.asBusiness },
  });
  if (!error && data) return { payment: data, errorKey: null };
  if (error instanceof FunctionsHttpError) {
    const body = (await error.context.json().catch(() => null)) as { error?: string } | null;
    if (body?.error && KNOWN_ERRORS.includes(body.error)) return { payment: null, errorKey: `book.errors.${body.error}` };
  }
  return { payment: null, errorKey: 'errors.generic' };
}

export function formatEuro(cents: number, language: string): string {
  return (cents / 100).toLocaleString(language, { style: 'currency', currency: 'EUR' });
}

export type MyBooking = {
  id: string;
  client_id: string;
  seller_id: string;
  service_title: string;
  starts_at: string;
  status: 'confirmed' | 'completed' | 'cancelled' | 'no_show';
  price_cents: number;
  refund_cents: number;
  ends_at: string;
  place: 'online' | 'sede' | 'domicilio';
  client_address: string | null;
  extra_cents: number;
  seller_fee_cents: number;
  client_name: string | null;
  seller_name: string | null;
  package_id: string | null;
  checked_in_at: string | null;
  auto_no_show_at: string | null;
  client_avatar: string | null;
  seller_avatar: string | null;
  /** True se il venditore appare come attività: l'immagine è il logo. */
  seller_logo: boolean;
};

/** Prenotazioni dell'utente, fatte o ricevute (la policy di lettura mostra solo quelle in cui è coinvolto). */
export async function listMyBookings(): Promise<{ bookings: MyBooking[]; errorKey: string | null }> {
  const { data, error } = await supabase
    .from('bookings')
    .select(
      'id, client_id, seller_id, service_title, starts_at, ends_at, status, price_cents, refund_cents, place, client_address, extra_cents, seller_fee_cents, package_id, checked_in_at, auto_no_show_at, client:profiles!bookings_client_id_fkey(full_name, avatar_path), seller:profiles!bookings_seller_id_fkey(full_name, avatar_path, trade_name, logo_path, display_as)',
    )
    .order('starts_at', { ascending: false })
    .limit(100);
  if (error) return { bookings: [], errorKey: 'errors.generic' };
  const rows = (data ?? []) as unknown as (Omit<MyBooking, 'client_name' | 'seller_name' | 'client_avatar' | 'seller_avatar' | 'seller_logo'> & { client: { full_name: string; avatar_path: string | null } | null; seller: { full_name: string; avatar_path: string | null; trade_name: string | null; logo_path: string | null; display_as: string | null } | null })[];
  return {
    bookings: rows.map(({ client, seller, ...b }) => ({ ...b, client_name: client?.full_name ?? null, seller_name: seller ? identityOf(seller).name : null, client_avatar: client?.avatar_path ?? null, seller_avatar: seller ? identityOf(seller).path : null, seller_logo: seller ? identityOf(seller).logo : false })),
    errorKey: null,
  };
}

/** Il venditore segna una sessione finita come conclusa o come assente (nessun rimborso). */
export async function markBookingOutcome(bookingId: string, outcome: 'completed' | 'no_show'): Promise<string | null> {
  const { error } = await supabase.rpc('mark_booking_outcome', { p_booking: bookingId, p_outcome: outcome });
  if (!error) return null;
  return error.message.includes('not_finished') ? 'bookings.errors.not_finished' : 'errors.generic';
}

/** Toglie dal titolo la durata tra parentesi, "(60 min)": la durata si mostra a parte. */
export const cleanTitle = (title: string): string => title.replace(/\s*\(\s*\d+\s*(min|minuti|minutes)\s*\)\s*$/i, '').trim() || title;
