// Ricevuta per chi vende come privato (prestazione occasionale): modello PDF precompilato con i dati della transazione.
// Non è un documento fiscale emesso da Timeet: il venditore la controlla, la firma e la invia al cliente.
// Vale anche per chiamate e mance; per le note di credito produce il modello di rettifica.
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'npm:pdf-lib@1.17.1';

export type ReceiptData = {
  number: string;              // «3/2026»
  issuedOn: Date;
  credit?: { originalNumber: string | null; originalDate: Date } | null;
  seller: { name: string; taxCode: string; address: string };
  client: { name: string; address: string | null; email: string | null };
  description: string;         // cosa si paga, già composto
  amountCents: number;         // compenso lordo
  withholdingCents: number;    // ritenuta 20% (cliente azienda), 0 altrimenti
};

const UNITS = ['', 'uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci', 'undici', 'dodici',
  'tredici', 'quattordici', 'quindici', 'sedici', 'diciassette', 'diciotto', 'diciannove'];
const TENS = ['', '', 'venti', 'trenta', 'quaranta', 'cinquanta', 'sessanta', 'settanta', 'ottanta', 'novanta'];

function below1000(n: number): string {
  if (n === 0) return '';
  const h = Math.floor(n / 100);
  const r = n % 100;
  let out = h === 0 ? '' : h === 1 ? 'cento' : `${UNITS[h]}cento`;
  if (r < 20) return out + UNITS[r];
  let tens = TENS[Math.floor(r / 10)];
  if (h > 0 && Math.floor(r / 10) === 8) out = out.slice(0, -1); // centottanta
  const u = r % 10;
  if (u === 1 || u === 8) tens = tens.slice(0, -1); // ventuno, ventotto
  out += tens + (u === 3 ? 'tré' : UNITS[u]);
  return out;
}

/** Numero intero in lettere, in italiano («milleduecentotrenta»). */
export function italianWords(n: number): string {
  if (n === 0) return 'zero';
  const parts: string[] = [];
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  if (millions) parts.push(millions === 1 ? 'unmilione' : `${below1000(millions)}milioni`);
  if (thousands) parts.push(thousands === 1 ? 'mille' : `${below1000(thousands)}mila`);
  if (rest) parts.push(below1000(rest));
  return parts.join('');
}

/** Importo in lettere come si scrive sulle ricevute: «sessanta/00». */
export function amountInWords(cents: number): string {
  return `${italianWords(Math.floor(cents / 100))}/${String(cents % 100).padStart(2, '0')}`;
}

const euro = (cents: number) => `${(cents / 100).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const day = (d: Date) => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(d);

/** Soglia oltre la quale serve la marca da bollo da 2 € sulla ricevuta. */
export const STAMP_DUTY_THRESHOLD_CENTS = 7747;

export async function buildReceiptPdf(r: ReceiptData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]); // A4
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.08, 0.08, 0.08);
  const muted = rgb(0.4, 0.4, 0.38);
  const left = 56;
  const width = 595.28 - left * 2;
  let y = 841.89 - 64;

  const text = (s: string, opts: { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; gap?: number } = {}) => {
    const font = opts.font ?? regular;
    const size = opts.size ?? 10.5;
    for (const line of wrap(s, font, size, width)) {
      page.drawText(line, { x: left, y, size, font, color: opts.color ?? ink });
      y -= size * 1.45;
    }
    y -= opts.gap ?? 4;
  };
  const rule = () => {
    page.drawLine({ start: { x: left, y: y + 6 }, end: { x: left + width, y: y + 6 }, thickness: 0.5, color: muted });
    y -= 10;
  };

  const title = r.credit ? `Nota di rettifica n. ${r.number} del ${day(r.issuedOn)}` : `Ricevuta n. ${r.number} del ${day(r.issuedOn)}`;
  text(title, { font: bold, size: 16, gap: 10 });
  if (r.credit) {
    text(`A rettifica della ricevuta${r.credit.originalNumber ? ` n. ${r.credit.originalNumber}` : ''} del ${day(r.credit.originalDate)}.`, { gap: 10 });
  }

  text('Prestatore', { font: bold, size: 9, color: muted, gap: 2 });
  text(r.seller.name, { font: bold });
  text(`Codice fiscale ${r.seller.taxCode}`);
  text(r.seller.address, { gap: 12 });

  text('Committente', { font: bold, size: 9, color: muted, gap: 2 });
  text(r.client.name, { font: bold });
  if (r.client.address) text(r.client.address);
  else if (r.client.email) text(r.client.email);
  y -= 8;
  rule();

  text(r.credit ? 'Importo rettificato per' : 'Ricevo la somma per', { font: bold, size: 9, color: muted, gap: 2 });
  text(`${r.description}, prestazione resa tramite la piattaforma Timeet.`, { gap: 12 });

  if (r.withholdingCents > 0) {
    text(`Compenso lordo: ${euro(r.amountCents)}`);
    text(`Ritenuta d'acconto 20%: ${euro(r.withholdingCents)}`);
    text(`Netto ${r.credit ? 'rettificato' : 'ricevuto'}: ${euro(r.amountCents - r.withholdingCents)}`, { font: bold, gap: 10 });
  } else {
    text(`Importo: ${euro(r.amountCents)} (euro ${amountInWords(r.amountCents)})`, { font: bold, gap: 10 });
  }

  text(
    "Prestazione di lavoro autonomo occasionale, non soggetta a IVA ai sensi degli artt. 1 e 5 del D.P.R. 633/1972 per mancanza del requisito dell'abitualità. Reddito diverso ai sensi dell'art. 67, comma 1, lettera l) del D.P.R. 917/1986.",
    { size: 9.5, color: muted, gap: 12 },
  );
  if (r.amountCents > STAMP_DUTY_THRESHOLD_CENTS) {
    page.drawRectangle({ x: left + width - 90, y: y - 70, width: 90, height: 70, borderColor: muted, borderWidth: 0.5 });
    page.drawText('Marca da bollo', { x: left + width - 80, y: y - 30, size: 8.5, font: regular, color: muted });
    page.drawText('da 2,00 €', { x: left + width - 72, y: y - 42, size: 8.5, font: regular, color: muted });
  }
  y -= 24;
  text(`Data ____________________`, { gap: 18 });
  text(`Firma ____________________`);

  return await pdf.save();
}

function wrap(s: string, font: PDFFont, size: number, max: number): string[] {
  const words = s.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > max && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}
