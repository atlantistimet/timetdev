import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

/**
 * Acquisto come azienda (migrazione 0051). I dati dell'attività li scrive solo la funzione `vat-check`, che verifica
 * la partita IVA; qui si leggono, e si legge sul pagamento com'è stata comprata una sessione o una chiamata.
 */
export type Billing = { billing_name: string; vat_number: string; billing_address: string | null; sdi_code: string | null; pec: string | null; use_by_default: boolean };

export type CheckoutInfo = { withholding: boolean; business_blocked: boolean; vat_rate: number };

export async function loadBilling(): Promise<Billing | null> {
  const { data } = await supabase.from('client_billing_profiles').select('billing_name, vat_number, billing_address, sdi_code, pec, use_by_default').maybeSingle();
  return (data as Billing | null) ?? null;
}

export async function loadCheckoutInfo(sellerId: string): Promise<CheckoutInfo> {
  const { data } = await supabase.rpc('checkout_info', { p_seller: sellerId });
  const row = (Array.isArray(data) ? data[0] : data) as CheckoutInfo | null | undefined;
  return { withholding: !!row?.withholding, business_blocked: !!row?.business_blocked, vat_rate: Number(row?.vat_rate ?? 0) };
}

const ERRORS = ['vat_invalid', 'vat_not_found', 'vat_unavailable', 'sdi_invalid', 'sdi_required', 'name_required'];

async function invoke<T>(body: Record<string, unknown>): Promise<{ data: T | null; errorKey: string | null }> {
  const { data, error } = await supabase.functions.invoke<T>('vat-check', { body });
  if (!error && data) return { data, errorKey: null };
  if (error instanceof FunctionsHttpError) {
    const res = (await error.context.json().catch(() => null)) as { error?: string } | null;
    if (res?.error && ERRORS.includes(res.error)) return { data: null, errorKey: `business.errors.${res.error}` };
  }
  return { data: null, errorKey: 'errors.generic' };
}

export const lookupVat = (vat: string) => invoke<{ name: string | null; address: string | null }>({ action: 'lookup', vat_number: vat });
export const saveBilling = (input: { vat: string; sdi?: string; pec?: string; name?: string }) =>
  invoke<{ ok: boolean }>({ action: 'save', vat_number: input.vat, sdi_code: input.sdi, pec: input.pec, name: input.name });
export const setBusinessDefault = (use: boolean) => invoke<{ ok: boolean }>({ action: 'set_default', use });

/** Come è stata comprata una prenotazione (anche di un pacchetto), una chiamata o un singolo pagamento. Null = da privato. */
export type BusinessPurchase = {
  role: 'client' | 'seller';
  billingName: string;
  vatNumber: string;
  address: string | null;
  sdiOrPec: string;
  /** Ritenuta in tutto (per un pacchetto: dell'intero pacchetto) e importo addebitato. */
  withholdingCents: number;
  paidCents: number;
  vatRate: number;
  sellerId: string;
  paidAt: string;
  tipsDisabled: boolean;
};

export type PurchaseTarget = { bookingId?: string; callId?: string; packageId?: string | null; paymentId?: string };

export async function loadBusinessPurchase(target: PurchaseTarget, me: string): Promise<BusinessPurchase | null> {
  const column = target.paymentId ? 'id' : target.callId ? 'call_id' : target.packageId ? 'package_id' : 'booking_id';
  const value = target.paymentId ?? target.callId ?? target.packageId ?? target.bookingId;
  if (!value) return null;
  const { data } = await supabase
    .from('payments')
    .select('status, amount_cents, captured_cents, withholding_cents, vat_rate, seller_id, created_at, client_billing_name, client_vat_number, client_billing_address, client_sdi_code, client_pec')
    .eq(column, value)
    .eq('client_is_business', true)
    .in('status', ['authorized', 'captured', 'refunded'])
    .order('created_at');
  const rows = (data ?? []) as {
    status: string; amount_cents: number; captured_cents: number; withholding_cents: number; vat_rate: number | null; seller_id: string; created_at: string;
    client_billing_name: string; client_vat_number: string; client_billing_address: string | null; client_sdi_code: string | null; client_pec: string | null;
  }[];
  const first = rows[0];
  if (!first) return null;
  const role = first.seller_id === me ? 'seller' : 'client';
  const info = await supabase.rpc('checkout_info', { p_seller: first.seller_id });
  const row = (Array.isArray(info.data) ? info.data[0] : info.data) as { tips_disabled?: boolean } | null | undefined;
  return {
    role,
    billingName: first.client_billing_name,
    vatNumber: first.client_vat_number,
    address: first.client_billing_address,
    sdiOrPec: first.client_sdi_code ?? first.client_pec ?? '',
    withholdingCents: rows.reduce((s, r) => s + r.withholding_cents, 0),
    paidCents: rows.reduce((s, r) => s + (r.status === 'authorized' ? 0 : r.captured_cents || r.amount_cents), 0),
    vatRate: Number(first.vat_rate ?? 0),
    sellerId: first.seller_id,
    paidAt: first.created_at,
    tipsDisabled: !!row?.tips_disabled,
  };
}
