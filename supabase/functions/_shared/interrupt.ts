// Interruzione consensuale di una sessione (migrazione 0064): calcolo di quanto paga il cliente e di quanto si rimborsa.
// Importi in centesimi, tempi in minuti. Regole (spec «Interruzione consensuale»):
//  - chiede il cliente: prima di metà dei minuti preventivati il venditore tiene il 50% della sessione, da metà in poi il 100%
//  - chiede il venditore: il cliente paga il 75% del tempo usato (proporzionale ai minuti preventivati); il venditore perde il resto
//  - tempo aggiunto con i prolungamenti: si paga solo quello usato (100% se chiede il cliente, 75% se chiede il venditore)
export type InterruptRole = 'client' | 'seller';
export type InterruptRule = 'client_before_half' | 'client_after_half' | 'seller';

export const SELLER_KEEPS_PCT = 75;
export const CLIENT_EARLY_PCT = 50;
export const REQUEST_TTL_MS = 60_000;
export const COOLDOWN_MS = 10 * 60_000;

export type InterruptInput = {
  by: InterruptRole;
  bookedMin: number; // minuti preventivati (senza prolungamenti)
  extraMin: number; // minuti aggiunti con i prolungamenti
  usedMin: number; // minuti già usati (interi, per eccesso)
  /** Pagamenti da considerare: `base` = sessione prenotata (una sola riga), `ext` = prolungamenti. Importi al netto di quanto già rimborsato. */
  parts: { paymentId: string; kind: 'base' | 'ext'; paidCents: number }[];
};

export type InterruptResult = {
  rule: InterruptRule;
  usedMin: number;
  paidCents: number;
  chargeCents: number; // quanto resta al venditore
  refundCents: number; // quanto torna al cliente
  stornoCents: number; // riga «storno» della ricevuta (minuti non utilizzati, o interruzione prima di metà)
  penaltyCents: number; // riga «riduzione del 25%» (solo se chiede il venditore)
  parts: { paymentId: string; refundCents: number }[];
};

const half = (cents: number, pct: number) => Math.round((cents * pct) / 100);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Minuti usati: dall'inizio conteggio a «adesso», interi per eccesso, minimo 1. */
export function usedMinutes(startMs: number, nowMs: number): number {
  return Math.max(1, Math.ceil((nowMs - startMs) / 60_000));
}

export function interruptCharge(input: InterruptInput): InterruptResult {
  const { by, bookedMin, extraMin } = input;
  const used = Math.max(1, input.usedMin);
  const usedBase = Math.min(used, bookedMin);
  const usedExtFraction = extraMin > 0 ? clamp(used - bookedMin, 0, extraMin) / extraMin : 0;
  const rule: InterruptRule = by === 'seller' ? 'seller' : used * 2 < bookedMin ? 'client_before_half' : 'client_after_half';

  let paid = 0;
  let charge = 0;
  let penalty = 0;
  const parts = input.parts.map((p) => {
    let keep: number;
    if (p.kind === 'base') {
      if (by === 'client') keep = rule === 'client_before_half' ? half(p.paidCents, CLIENT_EARLY_PCT) : p.paidCents;
      else {
        keep = half(Math.round((p.paidCents * usedBase) / bookedMin), SELLER_KEEPS_PCT);
        penalty += Math.round((p.paidCents * usedBase) / bookedMin) - keep;
      }
    } else if (by === 'client') keep = Math.round(p.paidCents * usedExtFraction);
    else {
      const usedPart = Math.round(p.paidCents * usedExtFraction);
      keep = half(usedPart, SELLER_KEEPS_PCT);
      penalty += usedPart - keep;
    }
    keep = clamp(keep, 0, p.paidCents);
    paid += p.paidCents;
    charge += keep;
    return { paymentId: p.paymentId, refundCents: p.paidCents - keep };
  });

  const refund = paid - charge;
  // righe della ricevuta: servizio (pagato) − storno − riduzione = totale che resta al venditore
  const penaltyCents = by === 'seller' ? penalty : 0;
  return { rule, usedMin: used, paidCents: paid, chargeCents: charge, refundCents: refund, stornoCents: refund - penaltyCents, penaltyCents, parts };
}
