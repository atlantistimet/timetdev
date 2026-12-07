// Acquisto come azienda: i dati verificati del cliente da congelare sul pagamento e se scatta la ritenuta.
// Dall'app arriva solo «compro per la mia attività»: dati e ritenuta si leggono sempre dal database.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

export type ClientFields = {
  client_is_business: boolean; client_billing_name: string | null; client_vat_number: string | null; client_vat_checked_at: string | null;
  client_sdi_code: string | null; client_pec: string | null; client_billing_address: string | null; client_wants_invoice: boolean;
};
export const CLIENT_COLUMNS = 'client_is_business, client_billing_name, client_vat_number, client_vat_checked_at, client_sdi_code, client_pec, client_billing_address, client_wants_invoice';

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

export async function businessFor(admin: SupabaseClient, userId: string, sellerId: string, asBusiness: boolean): Promise<Business> {
  if (!asBusiness) return { error: null, fields: {}, withholding: false };
  const { data: p } = await admin.from('client_billing_profiles')
    .select('billing_name, vat_number, billing_address, sdi_code, pec, vat_checked_at').eq('user_id', userId).maybeSingle();
  if (!p) return { error: 'business_data_required' };
  const withholding = await sellerWithholding(admin, sellerId);
  if (withholding && (await setting(admin, 'block_business_on_withholding', false))) return { error: 'business_blocked' };
  return {
    error: null,
    withholding,
    fields: {
      client_is_business: true, client_billing_name: p.billing_name, client_vat_number: p.vat_number, client_vat_checked_at: p.vat_checked_at,
      client_sdi_code: p.sdi_code, client_pec: p.pec, client_billing_address: p.billing_address, client_wants_invoice: true,
    },
  };
}
