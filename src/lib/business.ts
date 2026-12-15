import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

/**
 * Dati per il documento (migrazione 0051): da società o da privato. Li scrive solo la funzione `vat-check`;
 * qui si leggono, e si legge sul pagamento com'è stata comprata una sessione o una chiamata.
 */
export type BuyerKind = 'privato' | 'societa';
/** Regime di chi compra come società: il forfettario non trattiene la ritenuta. */
export type ClientRegime = 'ordinario' | 'forfettario';
export type Billing = {
  kind: BuyerKind; billing_name: string; email: string; tax_code: string; vat_number: string | null; street: string; postal_code: string; city: string; province: string;
  sdi_code: string | null; pec: string | null; doc_request: 'fattura' | 'ricevuta'; use_by_default: boolean; tax_regime: ClientRegime | null;
};
export type BillingProfiles = Record<BuyerKind, Billing | null>;

export type CheckoutInfo = { withholding: boolean; business_blocked: boolean; vat_rate: number; invoice_available: boolean };

export async function loadBilling(): Promise<BillingProfiles> {
  const { data } = await supabase.from('client_billing_profiles').select('*');
  const rows = (data ?? []) as Billing[];
  return { privato: rows.find((r) => r.kind === 'privato') ?? null, societa: rows.find((r) => r.kind === 'societa') ?? null };
}

export async function loadCheckoutInfo(sellerId: string): Promise<CheckoutInfo> {
  const { data } = await supabase.rpc('checkout_info', { p_seller: sellerId });
  const row = (Array.isArray(data) ? data[0] : data) as Partial<CheckoutInfo> | null | undefined;
  return { withholding: !!row?.withholding, business_blocked: !!row?.business_blocked, vat_rate: Number(row?.vat_rate ?? 0), invoice_available: row?.invoice_available !== false };
}

/** Controllo formale della partita IVA italiana (11 cifre con cifra di controllo): lo stesso del server. */
export function validItalianVat(v: string): boolean {
  if (!/^\d{11}$/.test(v) || v === '00000000000') return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(v[i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return (10 - (sum % 10)) % 10 === Number(v[10]);
}

const ERRORS = ['vat_invalid', 'sdi_invalid', 'sdi_required', 'name_required', 'tax_code_invalid', 'address_invalid', 'email_invalid', 'regime_required'];

async function invoke<T>(body: Record<string, unknown>): Promise<{ data: T | null; errorKey: string | null }> {
  const { data, error } = await supabase.functions.invoke<T>('vat-check', { body });
  if (!error && data) return { data, errorKey: null };
  if (error instanceof FunctionsHttpError) {
    const res = (await error.context.json().catch(() => null)) as { error?: string } | null;
    if (res?.error && ERRORS.includes(res.error)) return { data: null, errorKey: `business.errors.${res.error}` };
  }
  return { data: null, errorKey: 'errors.generic' };
}

export type BillingInput = {
  kind: BuyerKind; name: string; email: string; tax_code: string; street: string; postal_code: string; city: string; province: string;
  sdi_code?: string; pec?: string; vat_number?: string; doc_request?: 'fattura' | 'ricevuta'; tax_regime?: ClientRegime;
};
export const saveBilling = (input: BillingInput) => invoke<{ ok: boolean }>({ action: 'save', ...input });
export const setBillingDefault = (kind: BuyerKind, use: boolean) => invoke<{ ok: boolean }>({ action: 'set_default', kind, use });

/** Dati per il documento di una prenotazione (anche di un pacchetto), una chiamata o un pagamento. Null = nessun dato. */
export type BusinessPurchase = {
  role: 'client' | 'seller';
  isBusiness: boolean;
  billingName: string;
  email: string | null;
  vatNumber: string | null;
  taxCode: string | null;
  docRequest: 'fattura' | 'ricevuta';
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
    .select('*')
    .eq(column, value)
    .not('client_billing_name', 'is', null)
    .in('status', ['authorized', 'captured', 'refunded'])
    .order('created_at');
  const rows = (data ?? []) as {
    status: string; amount_cents: number; captured_cents: number; withholding_cents: number; vat_rate: number | null; seller_id: string; created_at: string;
    client_billing_name: string; client_vat_number: string | null; client_is_business: boolean; client_tax_code: string | null; client_doc_request: 'fattura' | 'ricevuta' | null; client_billing_address: string | null; client_sdi_code: string | null; client_pec: string | null; client_email: string | null; client_tax_regime?: ClientRegime | null;
  }[];
  const first = rows[0];
  if (!first) return null;
  const role = first.seller_id === me ? 'seller' : 'client';
  const info = await supabase.rpc('checkout_info', { p_seller: first.seller_id });
  const row = (Array.isArray(info.data) ? info.data[0] : info.data) as { tips_disabled?: boolean } | null | undefined;
  return {
    role,
    isBusiness: first.client_is_business,
    taxCode: first.client_tax_code,
    docRequest: first.client_doc_request ?? 'fattura',
    billingName: first.client_billing_name,
    email: first.client_email,
    vatNumber: first.client_vat_number,
    address: first.client_billing_address,
    sdiOrPec: first.client_sdi_code ?? first.client_pec ?? '',
    withholdingCents: rows.reduce((s, r) => s + r.withholding_cents, 0),
    paidCents: rows.reduce((s, r) => s + (r.status === 'authorized' ? 0 : r.captured_cents || r.amount_cents), 0),
    vatRate: Number(first.vat_rate ?? 0),
    sellerId: first.seller_id,
    paidAt: first.created_at,
    tipsDisabled: first.client_is_business && first.client_tax_regime !== 'forfettario' && !!row?.tips_disabled,
  };
}
