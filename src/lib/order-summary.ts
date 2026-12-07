import { Platform } from 'react-native';
import type { TFunction } from 'i18next';
import type { BusinessPurchase, PurchaseTarget } from '@/lib/business';
import { formatEuro } from '@/lib/booking';
import { f24DueDate } from '@/lib/f24';
import { printSummary } from '@/lib/sessions';
import { supabase } from '@/lib/supabase';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * «Riepilogo dell'ordine» per l'azienda che deve versare la ritenuta. Non è un documento fiscale e non deve
 * somigliargli. Sul telefono esce un PDF da condividere; sul web (o in una build senza il modulo di stampa)
 * si usa la stampa del riepilogo.
 */
export async function shareOrderSummary(t: TFunction, language: string, target: PurchaseTarget, p: BusinessPurchase): Promise<void> {
  const subjectId = target.paymentId ?? target.callId ?? target.packageId ?? target.bookingId ?? '';
  const [{ data: doc }, { data: seller }] = await Promise.all([
    supabase.from('fiscal_documents').select('taxable_cents, vat_cents').eq('subject_id', subjectId).eq('kind', 'documento').maybeSingle(),
    supabase.from('profiles').select('full_name').eq('id', p.sellerId).maybeSingle(),
  ]);
  const money = (c: number) => formatEuro(c, language);
  const day = (d: Date) => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  const paidAt = new Date(p.paidAt);
  const taxable = (doc as { taxable_cents: number } | null)?.taxable_cents ?? p.withholdingCents * 5;
  const vat = (doc as { vat_cents: number } | null)?.vat_cents ?? Math.round((taxable * p.vatRate) / 100);
  const title = t('business.summary.title');
  const lines = [
    `${t('business.summary.client')}: ${p.billingName} · ${t('business.vat')} ${p.vatNumber ?? ''}`,
    ...(p.email ? [`${t('business.email')}: ${p.email}`] : []),
    `${t('business.summary.seller')}: ${(seller as { full_name: string } | null)?.full_name ?? ''}`,
    `${t('business.summary.date')}: ${day(paidAt)}`,
    `${t('business.summary.taxable')}: ${money(taxable)}`,
    `${t('business.summary.vatAmount')}: ${money(vat)}`,
    `${t('business.summary.withholding')}: ${money(p.withholdingCents)}`,
    `${t('business.summary.charged')}: ${money(p.paidCents)}`,
    t('business.summary.f24', { date: day(f24DueDate(paidAt)) }),
    t('business.summary.cu', { year: paidAt.getFullYear() + 1 }),
    t('business.summary.docFromSeller'),
    t('business.summary.notFiscal'),
  ];
  if (Platform.OS !== 'web') {
    try {
      // moduli nativi caricati solo quando servono: una build precedente non li ha
      /* eslint-disable @typescript-eslint/no-require-imports */
      const Print = require('expo-print') as typeof import('expo-print');
      const Sharing = require('expo-sharing') as typeof import('expo-sharing');
      /* eslint-enable @typescript-eslint/no-require-imports */
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Helvetica,Arial,sans-serif;padding:40px;color:#151515}h1{font-size:20px}p{font-size:13px;line-height:1.5}</style></head><body><h1>${esc(title)}</h1>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</body></html>`;
      const { uri } = await Print.printToFileAsync({ html });
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: title });
      return;
    } catch (error) {
      console.warn('PDF non disponibile in questa build', error);
    }
  }
  await printSummary(title, lines);
}
