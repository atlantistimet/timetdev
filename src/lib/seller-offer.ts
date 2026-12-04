import { supabase } from '@/lib/supabase';
import { loadMyPrivate } from '@/lib/my-private';

/** Lunghezza ammessa di «Cosa offri e a chi?» (la stessa del vincolo nel database, migrazione 0046). */
export const OFFER_MIN = 20;
export const OFFER_MAX = 500;

/** Il proprio testo «Cosa offri e a chi?», o stringa vuota (colonna privata: arriva da my_profile_private()). */
export async function loadSellerOffer(): Promise<{ offer: string; errorKey: string | null }> {
  const { data, error } = await loadMyPrivate();
  if (error) return { offer: '', errorKey: 'errors.generic' };
  return { offer: data?.seller_offer ?? '', errorKey: null };
}

/** Controllo prima di salvare: restituisce la chiave dell'errore o null. */
export function checkSellerOffer(text: string): string | null {
  const len = text.trim().length;
  if (len < OFFER_MIN) return 'sellStart.errShort';
  if (len > OFFER_MAX) return 'sellStart.errLong';
  return null;
}

export async function saveSellerOffer(userId: string, text: string): Promise<string | null> {
  const invalid = checkSellerOffer(text);
  if (invalid) return invalid;
  const { error } = await supabase.from('profiles').update({ seller_offer: text.trim() }).eq('id', userId);
  return error ? 'errors.generic' : null;
}
