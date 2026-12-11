// I dati del cliente per il documento, da congelare sul pagamento, e se scatta la ritenuta (solo società).
// Dall'app arriva solo «compro come società»: dati e ritenuta si leggono sempre dal database.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

export type ClientFields = {
  client_is_business: boolean; client_billing_name: string | null; client_vat_number: string | null; client_vat_checked_at: string | null;
  client_sdi_code: string | null; client_pec: string | null; client_email: string | null; client_billing_address: string | null; client_wants_invoice: boolean; client_tax_code: string | null; client_doc_request: string | null; client_tax_regime: string | null;
};
export const CLIENT_COLUMNS = 'client_is_business, client_billing_name, client_vat_number, client_vat_checked_at, client_sdi_code, client_pec, client_email, client_billing_address, client_wants_invoice, client_tax_code, client_doc_request, client_tax_regime';

export async function sellerWithholding(admin: SupabaseClient, sellerId: string): Promise<boolean> {
  const { data, error } = await admin.rpc('seller_fiscal_profile', { p_seller: sellerId });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { withholding?: boolean } | null;
  return !!row?.withholding;
}

export async function setting(admin: SupabaseClient, key: string, fallback: boolean): Promise<boolean> {
  const { data } = await admin.from('app_settings').select('value').eq('key', key).maybeSingle();
  return typeof data?.value === 'boolean' ? data.value : fallback;
}

export type Business = { error: 'business_data_required' | 'business_blocked' } | { error: null; fields: Partial<ClientFields>; withholding: boolean };

type Row = {
  billing_name: string; email: string; tax_code: string; vat_number: string | null; street: string; postal_code: string; city: string; province: string;
  sdi_code: string | null; pec: string | null; doc_request: string; vat_checked_at: string | null; use_by_default: boolean; tax_regime: string | null;
};

function frozen(p: Row): Partial<ClientFields> {
  return {
    client_billing_name: p.billing_name, client_email: p.email, client_tax_code: p.tax_code, client_sdi_code: p.sdi_code, client_pec: p.pec,
    client_billing_address: `${p.street}, ${p.postal_code} ${p.city} (${p.province})`,
    client_tax_regime: p.tax_regime,
    client_doc_request: p.doc_request, client_wants_invoice: p.doc_request === 'fattura',
  };
}

export async function businessFor(admin: SupabaseClient, userId: string, sellerId: string, asBusiness: boolean): Promise<Business> {
  const { data } = await admin.from('client_billing_profiles')
    .select('billing_name, email, tax_code, vat_number, street, postal_code, city, province, sdi_code, pec, doc_request, vat_checked_at, use_by_default, tax_regime')
    .eq('user_id', userId).eq('kind', asBusiness ? 'societa' : 'privato').maybeSingle();
  const p = data as Row | null;
  if (!asBusiness) return { error: null, fields: p?.use_by_default ? frozen(p) : {}, withholding: false };
  if (!p?.tax_regime) return { error: 'business_data_required' };
  // chi è in regime forfettario non è sostituto d'imposta: paga il prezzo pieno
  const withholding = p.tax_regime === 'ordinario' && (await sellerWithholding(admin, sellerId));
  if (withholding && (await setting(admin, 'block_business_on_withholding', false))) return { error: 'business_blocked' };
  return {
    error: null,
    withholding,
    fields: { ...frozen(p), client_is_business: true, client_vat_number: p.vat_number, client_vat_checked_at: p.vat_checked_at, client_doc_request: 'fattura', client_wants_invoice: true },
  };
}
