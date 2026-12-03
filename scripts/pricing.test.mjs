// Prove del motore dei prezzi: gli esempi della specifica fiscale (v4) e gli scaglioni del fisso.
// Si lanciano con `npm test` (Node esegue direttamente il file TypeScript, che non importa nulla).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { feeBreakdown, fixedFeeCents, priceForNet, priceForReceived } from '../src/lib/pricing.ts';

test('scaglioni del fisso: i confini stanno nello scaglione più basso', () => {
  const at = (c) => fixedFeeCents(c);
  assert.deepEqual([at(100), at(500), at(501), at(1000), at(1001), at(1500), at(1501), at(10000)], [0, 0, 50, 50, 100, 100, 150, 150]);
});

test('prezzo 100 € senza IVA: il cliente paga 101,50, la commissione è 7,60, restano 92,40', () => {
  const b = feeBreakdown({ priceCents: 10000, vatRatePct: 0 });
  assert.equal(b.totalChargeCents, 10150);
  assert.equal(b.taxableCents, 10000);
  assert.deepEqual([b.sellerFixedCents, b.sellerPercentCents, b.sellerVatOnFeeCents, b.sellerFeeCents], [150, 500, 110, 760]);
  assert.equal(b.netToSellerCents, 9240);
  assert.equal(b.applicationFeeCents, 150 + 760);
});

test('prezzo 100 € con IVA 22%: imponibile 81,97, IVA 18,03, commissione 6,50, restano 75,47', () => {
  const b = feeBreakdown({ priceCents: 10000, vatRatePct: 22 });
  assert.deepEqual([b.taxableCents, b.vatOnPriceCents], [8197, 1803]);
  assert.deepEqual([b.sellerFixedCents, b.sellerPercentCents, b.sellerVatOnFeeCents, b.sellerFeeCents], [150, 410, 90, 650]);
  assert.equal(b.netToSellerCents, 7547);
});

test('importo incassato: con IVA 22% 93,50 = imponibile 76,64 + IVA da versare 16,86 (si detrae l\'IVA sulla commissione, 1,17)', () => {
  const b = feeBreakdown({ priceCents: 10000, vatRatePct: 22 });
  assert.equal(b.sellerReceivesCents, 9350);
  assert.equal(b.sellerFeeVatCents, 117);
  assert.deepEqual([b.vatToPayCents, b.taxableAfterFeeCents], [1686, 7664]);
  assert.equal(b.taxableAfterFeeCents + b.vatToPayCents, b.sellerReceivesCents);
});

test('importo incassato senza IVA: 92,40 tutto imponibile, la commissione non si detrae', () => {
  const b = feeBreakdown({ priceCents: 10000, vatRatePct: 0 });
  assert.deepEqual([b.vatDeductible, b.vatToPayCents, b.taxableAfterFeeCents, b.sellerReceivesCents], [false, 0, 9240, 9240]);
});

test('ritenuta: professionista ordinario, prezzo 122 €, cliente azienda: paga 103,50, al venditore 94,40, gli resta 72,40', () => {
  const b = feeBreakdown({ priceCents: 12200, vatRatePct: 22, withholding: true });
  assert.equal(b.withholdingCents, 2000);
  assert.equal(b.totalChargeCents, 10350);
  assert.equal(b.sellerFeeCents, 760);
  assert.equal(b.sellerReceivesCents, 9440);
  assert.equal(b.netAfterWithholdingCents, 7240);
});

test('il fisso da 1,50 € è IVA inclusa: 1,23 + 0,27', () => {
  const b = feeBreakdown({ priceCents: 10000, vatRatePct: 0 });
  assert.deepEqual([b.clientFeeTaxableCents, b.clientFeeVatCents], [123, 27]);
});

test('calcolo inverso «Voglio incassare…»: per 100 € servono 108,09 € senza IVA e 131,87 € con IVA 22% (il minimo esatto; la v4 dice 108,10)', () => {
  assert.equal(priceForNet(10000, 0), 10809);
  assert.equal(priceForNet(10000, 22), 13187);
  for (const [net, r] of [[10000, 0], [10000, 22], [300, 0], [900, 22], [1200, 10]]) {
    const p = priceForNet(net, r);
    assert.ok(feeBreakdown({ priceCents: p, vatRatePct: r }).netToSellerCents >= net, `netto ${net} con IVA ${r}`);
  }
});

test('venditore Pro: niente fisso lato venditore, il cliente lo paga', () => {
  const b = feeBreakdown({ priceCents: 10000, vatRatePct: 0, isPro: true });
  assert.equal(b.sellerFixedCents, 0);
  assert.equal(b.clientFeeCents, 150);
  assert.equal(b.sellerFeeCents, 500 + 110);
});

test('prezzi bassi: fino a 5 € nessun fisso, solo la percentuale al venditore', () => {
  const b = feeBreakdown({ priceCents: 500, vatRatePct: 0 });
  assert.deepEqual([b.clientFeeCents, b.sellerFixedCents, b.sellerFeeCents], [0, 0, 31]);
  assert.equal(b.totalChargeCents, 500);
});

test('mancia: solo il 5% sull’imponibile, nessun fisso e nessuna commissione cliente', () => {
  const b = feeBreakdown({ priceCents: 1000, vatRatePct: 0, kind: 'tip' });
  assert.deepEqual([b.clientFeeCents, b.sellerFixedCents, b.sellerFeeCents], [0, 0, 61]);
});

test('chiamata: 0,50 € per lato solo sul primo blocco, più il 5% al venditore', () => {
  const first = feeBreakdown({ priceCents: 750, vatRatePct: 0, kind: 'call', isFirstBlock: true });
  const next = feeBreakdown({ priceCents: 750, vatRatePct: 0, kind: 'call', isFirstBlock: false });
  assert.deepEqual([first.clientFeeCents, first.sellerFixedCents], [50, 50]);
  assert.deepEqual([next.clientFeeCents, next.sellerFixedCents], [0, 0]);
});

test('la copia per le funzioni del server è identica a quella dell’app', () => {
  const app = readFileSync(new URL('../src/lib/pricing.ts', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../supabase/functions/_shared/pricing.ts', import.meta.url), 'utf8');
  assert.equal(server, app);
});

test('«Voglio incassare»: il prezzo più basso che porta almeno quell\'importo incassato', () => {
  assert.equal(priceForReceived(9350, 22), 10000);
  assert.equal(priceForReceived(9240, 0), 10000);
  assert.equal(priceForReceived(10000, 22), 10684);
  for (const [t, r] of [[1, 0], [473, 22], [1999, 10], [25000, 4]]) {
    const p = priceForReceived(t, r);
    assert.ok(feeBreakdown({ priceCents: p, vatRatePct: r }).sellerReceivesCents >= t);
    assert.ok(feeBreakdown({ priceCents: p - 1, vatRatePct: r }).sellerReceivesCents < t || p === 1);
  }
});
