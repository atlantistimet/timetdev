// Chi torna indietro dal pagamento (per esempio per passare da privato ad azienda) non deve restare bloccato dal
// proprio tentativo: gli acquisti mai pagati dello stesso cliente che si sovrappongono ai nuovi orari si annullano.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { stripeRequest, StripeError } from './stripe.ts';

export async function cancelUnpaidAttempts(admin: SupabaseClient, userId: string, sellerId: string, windows: { start: Date; end: Date }[]): Promise<void> {
  const { data: mine } = await admin.from('bookings').select('id, package_id, starts_at, ends_at')
    .eq('client_id', userId).eq('seller_id', sellerId).eq('status', 'confirmed').gt('ends_at', new Date().toISOString());
  const clash = (mine ?? []).filter((b) => windows.some((w) => Date.parse(b.starts_at) < w.end.getTime() && Date.parse(b.ends_at) > w.start.getTime()));
  const done = new Set<string>();
  for (const b of clash) {
    const column = b.package_id ? 'package_id' : 'booking_id';
    const key = (b.package_id ?? b.id) as string;
    if (done.has(key)) continue;
    done.add(key);
    const { data: pay } = await admin.from('payments').select('id, stripe_payment_intent_id, stripe_account_id')
      .eq(column, key).eq('payer_id', userId).eq('status', 'pending').maybeSingle();
    if (!pay) continue; // pagata, o senza pagamento: resta
    try {
      await stripeRequest('POST', `/v1/payment_intents/${pay.stripe_payment_intent_id}/cancel`, {}, { stripeAccount: pay.stripe_account_id, idempotencyKey: `timeet-retry-${pay.id}` });
    } catch (e) {
      console.error('Annullamento tentativo precedente fallito', pay.stripe_payment_intent_id, e instanceof StripeError ? JSON.stringify(e.body) : e);
      continue; // magari è già stato pagato: allora resta e il controllo sugli orari lo vede
    }
    await admin.from('payments').update({ status: 'canceled' }).eq('id', pay.id).eq('status', 'pending');
    await admin.from('bookings').update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
      .eq(b.package_id ? 'package_id' : 'id', key).eq('status', 'confirmed');
  }
}
