// Scadenza del versamento della ritenuta (F24, codice 1040): il 16 del mese successivo al pagamento;
// se cade di sabato, domenica o festivo, il primo giorno lavorativo dopo. Nessuna dipendenza: lo verifica `npm test`.

const FIXED_HOLIDAYS = ['1-1', '1-6', '4-25', '5-1', '6-2', '8-15', '11-1', '12-8', '12-25', '12-26'];

/** Domenica di Pasqua (algoritmo gregoriano anonimo). */
function easter(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return new Date(Date.UTC(year, month - 1, ((h + l - 7 * m + 114) % 31) + 1));
}

function isWorkingDay(d: Date): boolean {
  if (d.getUTCDay() === 0 || d.getUTCDay() === 6) return false;
  if (FIXED_HOLIDAYS.includes(`${d.getUTCMonth() + 1}-${d.getUTCDate()}`)) return false;
  const monday = easter(d.getUTCFullYear());
  monday.setUTCDate(monday.getUTCDate() + 1);
  return monday.getTime() !== d.getTime();
}

/** Giorno di scadenza (mezzogiorno UTC, così il giorno non cambia con il fuso italiano). */
export function f24DueDate(paidAt: Date): Date {
  const d = new Date(Date.UTC(paidAt.getFullYear(), paidAt.getMonth() + 1, 16));
  while (!isWorkingDay(d)) d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCHours(12);
  return d;
}
