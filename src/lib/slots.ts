/** Finestra libera [from, to) in millisecondi. */
export type Interval = { from: number; to: number };

/** Passi che il venditore può scegliere tra un orario prenotabile e il successivo (minuti). */
export const SLOT_STEPS = [5, 15, 30, 45, 60, 75] as const;
export const DEFAULT_SLOT_STEP = 15;

/**
 * Orari di inizio proposti al cliente: l'inizio di ogni finestra e poi ogni `stepMin` minuti, purché futuri e con
 * tutta la durata dentro la stessa finestra continua (le finestre arrivano già senza l'occupato).
 * Con un passo che divide l'ora (5, 15, 30, 60) gli orari sono quelli «tondi» dell'orologio; con 45 e 75 si parte
 * dall'inizio della finestra.
 */
export function startsInWindows(windows: Interval[], durationMin: number, now: number, stepMin: number = DEFAULT_SLOT_STEP): number[] {
  const len = durationMin * 60_000;
  const step = stepMin * 60_000;
  const clock = 3_600_000 % step === 0;
  const out = new Set<number>();
  for (const w of windows) {
    const candidates = [w.from];
    if (clock) for (let t = Math.ceil((w.from + 1) / step) * step; t < w.to; t += step) candidates.push(t);
    else for (let t = w.from + step; t < w.to; t += step) candidates.push(t);
    for (const start of candidates) if (start > now && start + len <= w.to) out.add(start);
  }
  return [...out].sort((a, b) => a - b);
}
