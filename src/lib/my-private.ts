import { supabase } from '@/lib/supabase';

/**
 * Colonne private del proprio profilo (lingua, 18+, scelte fiscali, blocco delle vendite, «Cosa offri e a chi?»).
 * Dalla tabella profiles si leggono solo le colonne pubbliche (migrazione 0049): le proprie private arrivano da
 * my_profile_private() (migrazione 0048), che restituisce solo la riga di chi è entrato.
 */
export type MyPrivate = {
  preferred_lang: string | null;
  adult_confirmed_at: string | null;
  is_admin: boolean | null;
  seller_subject: string | null;
  tax_regime: string | null;
  vat_rate: number | string | null;
  vat_nature: string | null;
  sanitary_to_individuals: boolean | null;
  entity_kind: string | null;
  fiscal_updated_at: string | null;
  selling_blocked_at: string | null;
  selling_blocked_reason: string | null;
  seller_offer: string | null;
  seller_offer_updated_at: string | null;
};

/** Null se non c'è la riga; `error` se la lettura non è riuscita. */
export async function loadMyPrivate(): Promise<{ data: MyPrivate | null; error: boolean }> {
  const { data, error } = await supabase.rpc('my_profile_private').maybeSingle<MyPrivate>();
  return { data: data ?? null, error: !!error };
}
