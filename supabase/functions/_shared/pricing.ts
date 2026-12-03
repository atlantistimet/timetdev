// Motore dei prezzi di Timeet: l'unica fonte delle formule su commissioni, IVA e ritenuta.
// Questo file NON importa nulla, così la stessa copia gira nell'app e nelle funzioni del server (Deno):
// `supabase/functions/_shared/pricing.ts` deve essere identico (lo verifica `npm test`).
//
// Convenzioni (decise da Nicolò):
//  - il prezzo scritto dal venditore è il prezzo finale per il cliente, IVA compresa;
//  - le quote FISSE sono IVA inclusa; le quote PERCENTUALI sono IVA esclusa, sull'imponibile;
//  - l'IVA sulla commissione di Timeet è sempre al 22%, qualunque sia l'aliquota del venditore;
//  - importi sempre in centesimi interi; un solo arrotondamento (a metà verso l'alto) per ogni commissione.
// Tutto il calcolo è in numeri interi: niente errori da virgola mobile ai mezzi centesimi.

export const PERCENT_FEE = 5; // % sull'imponibile
export const FEE_VAT_RATE = 22; // % IVA sulla commissione
export const WITHHOLDING_RATE = 20; // % ritenuta d'acconto
export const CALL_FIXED_FEE_CENTS = 50;

/** Scaglioni del fisso per prenotazioni e pacchetti, sul prezzo esposto (2 dicembre 2026): fino a 5 € nulla, poi 0,50 / 1,00 / 1,50 €. */
export const FIXED_FEE_TIERS: readonly { upToCents: number; feeCents: number }[] = [
  { upToCents: 500, feeCents: 0 },
  { upToCents: 1000, feeCents: 50 },
  { upToCents: 1500, feeCents: 100 },
  { upToCents: Infinity, feeCents: 150 },
];

export type FeeKind = 'booking' | 'package' | 'call' | 'tip';

export type FeeInput = {
  /** Prezzo esposto al cliente, IVA compresa (per le chiamate: la base del blocco). */
  priceCents: number;
  /** Aliquota IVA del venditore in punti percentuali interi (22, 10, 5, 4); 0 se non applica IVA. */
  vatRatePct: number;
  isPro?: boolean;
  /** `booking` = slot, a tempo, offerta; `package` = pacchetto (scaglione sul totale, una volta sola). */
  kind?: FeeKind;
  /** Solo per le chiamate: il fisso si applica una volta sola, sul primo blocco. */
  isFirstBlock?: boolean;
  /** Cliente azienda validata verso un venditore soggetto a ritenuta: il cliente paga il netto e versa lui il 20%. */
  withholding?: boolean;
};

export type FeeBreakdown = {
  priceCents: number;
  taxableCents: number;
  vatOnPriceCents: number;
  /** Commissione cliente (quota fissa, IVA inclusa). */
  clientFeeCents: number;
  /** Commissione venditore: fisso + percentuale + IVA sulla commissione. */
  sellerFixedCents: number;
  sellerPercentCents: number;
  sellerVatOnFeeCents: number;
  sellerFeeCents: number;
  /** Del fisso (IVA inclusa): parte imponibile e parte IVA, per i documenti di Timeet. */
  clientFeeTaxableCents: number;
  clientFeeVatCents: number;
  sellerFixedTaxableCents: number;
  sellerFixedVatCents: number;
  withholdingCents: number;
  /** Quanto paga il cliente: prezzo + commissione cliente − ritenuta. */
  totalChargeCents: number;
  /** `application_fee` per Stripe: commissione cliente + commissione venditore. */
  applicationFeeCents: number;
  /** Quanto arriva sul conto del venditore: addebito − application fee (comprende l'IVA da versare). */
  sellerReceivesCents: number;
  /** «Ti resta»: imponibile − commissione venditore (IVA esclusa, prima della ritenuta). */
  netToSellerCents: number;
  /** IVA contenuta nella commissione del venditore (quella sul 5% più quella nel fisso). */
  sellerFeeVatCents: number;
  /** Il venditore che applica IVA la detrae dall'IVA sulle sue vendite; forfettari, occasionali ed esenti no. */
  vatDeductible: boolean;
  /** IVA che il venditore deve versare: IVA sul prezzo − IVA detraibile sulla commissione. */
  vatToPayCents: number;
  /** «di cui imponibile» dell'importo incassato: quanto resta al venditore senza l'IVA da versare. */
  taxableAfterFeeCents: number;
  /** Come sopra, meno la ritenuta che il cliente versa all'erario al posto del venditore. */
  netAfterWithholdingCents: number;
};

/** Divisione intera con arrotondamento a metà verso l'alto (valori non negativi). */
function roundDiv(n: number, d: number): number {
  return Math.floor((2 * n + d) / (2 * d));
}

/** Quota fissa per prenotazioni e pacchetti, dal prezzo esposto. */
export function fixedFeeCents(priceCents: number): number {
  for (const t of FIXED_FEE_TIERS) if (priceCents <= t.upToCents) return t.feeCents;
  return 0;
}

function fixedFees(kind: FeeKind, priceCents: number, isFirstBlock: boolean, isPro: boolean): { client: number; seller: number } {
  if (kind === 'tip') return { client: 0, seller: 0 };
  if (kind === 'call') {
    const f = isFirstBlock ? CALL_FIXED_FEE_CENTS : 0;
    return { client: f, seller: isPro ? 0 : f };
  }
  const f = fixedFeeCents(priceCents);
  return { client: f, seller: isPro ? 0 : f };
}

export function feeBreakdown(input: FeeInput): FeeBreakdown {
  const { priceCents: p, vatRatePct: r } = input;
  const kind = input.kind ?? 'booking';
  const isPro = input.isPro ?? false;
  const fixed = fixedFees(kind, p, input.isFirstBlock ?? true, isPro);

  const taxable = roundDiv(p * 100, 100 + r);
  const vatOnPrice = p - taxable;
  // 5% dell'imponibile esatto, e lo stesso con l'IVA 22% sopra (un solo arrotondamento ciascuno)
  const percent = roundDiv(PERCENT_FEE * p, 100 + r);
  const percentWithVat = roundDiv(PERCENT_FEE * (100 + FEE_VAT_RATE) * p, 100 * (100 + r));
  const vatOnFee = percentWithVat - percent;
  const sellerFee = fixed.seller + percentWithVat;

  const withholding = input.withholding ? roundDiv(taxable * WITHHOLDING_RATE, 100) : 0;
  const totalCharge = p + fixed.client - withholding;
  const applicationFee = fixed.client + sellerFee;
  const netToSeller = taxable - sellerFee;
  const vatIn = (f: number) => roundDiv(f * FEE_VAT_RATE, 100 + FEE_VAT_RATE);
  const sellerFeeVat = vatOnFee + vatIn(fixed.seller);
  const vatDeductible = r > 0;
  const vatToPay = vatOnPrice - (vatDeductible ? sellerFeeVat : 0);
  const sellerReceives = totalCharge - applicationFee;

  return {
    priceCents: p,
    taxableCents: taxable,
    vatOnPriceCents: vatOnPrice,
    clientFeeCents: fixed.client,
    sellerFixedCents: fixed.seller,
    sellerPercentCents: percent,
    sellerVatOnFeeCents: vatOnFee,
    sellerFeeCents: sellerFee,
    clientFeeVatCents: vatIn(fixed.client),
    clientFeeTaxableCents: fixed.client - vatIn(fixed.client),
    sellerFixedVatCents: vatIn(fixed.seller),
    sellerFixedTaxableCents: fixed.seller - vatIn(fixed.seller),
    withholdingCents: withholding,
    totalChargeCents: totalCharge,
    applicationFeeCents: applicationFee,
    sellerReceivesCents: sellerReceives,
    netToSellerCents: netToSeller,
    sellerFeeVatCents: sellerFeeVat,
    vatDeductible,
    vatToPayCents: vatToPay,
    taxableAfterFeeCents: sellerReceives - vatToPay,
    netAfterWithholdingCents: netToSeller - withholding,
  };
}

/**
 * Calcolo inverso, per «Voglio incassare…»: il prezzo esposto più basso che lascia al venditore
 * almeno `netCents`. Con il fisso a scaglioni si prova ogni scaglione e si tiene quello coerente col proprio prezzo.
 * Ritorna null se nessun prezzo funziona (non dovrebbe succedere).
 */
export function priceForNet(netCents: number, vatRatePct: number, opts: { isPro?: boolean; kind?: FeeKind } = {}): number | null {
  const kind = opts.kind ?? 'booking';
  const isPro = opts.isPro ?? false;
  const fixedCandidates = kind === 'call' ? [isPro ? 0 : CALL_FIXED_FEE_CENTS] : kind === 'tip' || isPro ? [0] : FIXED_FEE_TIERS.map((t) => t.feeCents);
  // P = (1 + r) · (netto + F) / (1 − 5% · 1,22) = (1 + r) · (netto + F) / 0,939
  const pctKeep = 10000 - PERCENT_FEE * (100 + FEE_VAT_RATE); // 9390, cioè 0,939 su 10000
  let best: number | null = null;
  for (const f of fixedCandidates) {
    // si parte un po' sotto la stima e si sale: con gli arrotondamenti il minimo esatto può stare un centesimo sotto
    let price = Math.max(1, Math.floor(((100 + vatRatePct) * (netCents + f) * 100) / pctKeep) - 2);
    for (let guard = 0; guard < 10; guard++, price += 1) {
      const b = feeBreakdown({ priceCents: price, vatRatePct, isPro, kind });
      if (b.sellerFixedCents !== f) continue; // un altro scaglione: non è il caso che stiamo provando
      if (b.netToSellerCents >= netCents) {
        if (best === null || price < best) best = price;
        break;
      }
    }
  }
  return best;
}

/**
 * Calcolo inverso sull'«Importo incassato» (quello del riquadro verde, IVA da versare compresa):
 * il prezzo esposto più basso con cui al venditore arrivano almeno `receiveCents`. Null se non si trova.
 */
export function priceForReceived(receiveCents: number, vatRatePct: number, opts: { isPro?: boolean; kind?: FeeKind } = {}): number | null {
  if (receiveCents <= 0) return null;
  const kind = opts.kind ?? 'booking';
  const isPro = opts.isPro ?? false;
  // incassato ≈ P − F − 6,1% dell'imponibile: si parte dalla stima con il fisso più alto, un po' sotto, e si sale
  const keep = 100 + vatRatePct - PERCENT_FEE * (100 + FEE_VAT_RATE) / 100; // in centesimi di punto
  let price = Math.max(1, Math.floor(((receiveCents + (isPro ? 0 : 150)) * (100 + vatRatePct)) / keep) - 400);
  for (let guard = 0; guard < 1000; guard++, price += 1) {
    if (feeBreakdown({ priceCents: price, vatRatePct, isPro, kind }).sellerReceivesCents >= receiveCents) return price;
  }
  return null;
}
