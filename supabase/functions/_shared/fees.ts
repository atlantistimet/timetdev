// Commissioni Timeet nei pagamenti (importi in centesimi). Le formule stanno nel motore dei prezzi (`pricing.ts`,
// lo stesso file che usa l'app): qui solo l'adattamento ai dati del venditore e le costanti delle chiamate.
//  - prenotazioni e pacchetti: fisso a scaglioni (0 / 0,50 / 1,00 / 1,50 €) a testa + 5% (con IVA 22%) al venditore; Pro: niente fisso
//  - chiamate al minuto: il cliente paga solo 0,50 € sul primo blocco; il venditore 0,50 € (Pro: no) + 5% su ogni blocco
//  - mance: solo il 5% al venditore, niente fisso
// La base di calcolo è prezzo del servizio + eventuale extra (trasferta/spazio).
import { feeBreakdown, type FeeKind } from './pricing.ts';

export type Fees = { clientFeeCents: number; sellerFeeCents: number; applicationFeeCents: number; totalChargeCents: number; withholdingCents: number };

/** Dati del venditore che servono al calcolo: colonne `is_pro, tax_regime, vat_rate` di `profiles`. */
export type SellerPricing = { is_pro?: boolean | null; tax_regime?: string | null; vat_rate?: number | string | null };
export const SELLER_PRICING_COLUMNS = 'is_pro, tax_regime, vat_rate';

/** Aliquota IVA usata per il prezzo: solo il regime ordinario applica IVA (come `vatRateForPricing` nell'app). */
export function sellerVatRate(s: SellerPricing | null | undefined): number {
  const rate = s?.vat_rate === null || s?.vat_rate === undefined ? 0 : Number(s.vat_rate);
  return s?.tax_regime === 'ordinario' && rate > 0 ? rate : 0;
}

/** `withholding`: cliente azienda verso un venditore soggetto a ritenuta → `totalChargeCents` è al netto del 20%. */
function fees(priceCents: number, seller: SellerPricing | null | undefined, kind: FeeKind, isFirstBlock = true, withholding = false): Fees {
  const b = feeBreakdown({ priceCents, vatRatePct: sellerVatRate(seller), isPro: !!seller?.is_pro, kind, isFirstBlock, withholding });
  return { clientFeeCents: b.clientFeeCents, sellerFeeCents: b.sellerFeeCents, applicationFeeCents: b.applicationFeeCents, totalChargeCents: b.totalChargeCents, withholdingCents: b.withholdingCents };
}

export const bookingFees = (baseCents: number, seller: SellerPricing | null | undefined, withholding = false): Fees => fees(baseCents, seller, 'booking', true, withholding);
export const packageFees = (baseCents: number, seller: SellerPricing | null | undefined, withholding = false): Fees => fees(baseCents, seller, 'package', true, withholding);
export const tipFees = (amountCents: number, seller: SellerPricing | null | undefined, withholding = false): Fees => fees(amountCents, seller, 'tip', true, withholding);
export const callBlockFees = (baseCents: number, isFirstBlock: boolean, seller: SellerPricing | null | undefined): Fees =>
  fees(baseCents, seller, 'call', isFirstBlock);

// ---------- Chiamate al minuto ----------
export const CALL_BLOCK_MIN = 15;
export const CALL_MIN_BILLED_MIN = 5;
export const CALL_MAX_MIN = 60;
export const CALL_RING_SECONDS = 60;
/** I battiti arrivano ogni 10 s: oltre questa soglia senza battiti la persona è considerata caduta. */
export const CALL_STALE_SECONDS = 75;

/** Tariffa minima al minuto: sotto, la commissione (con la quota fissa) supererebbe l'incasso dei 5 minuti minimi. */
export const CALL_MIN_RATE_CENTS = 50;
export const CALL_AWAITING_PAYMENT_MINUTES = 15;
