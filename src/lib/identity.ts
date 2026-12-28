/** Come un venditore appare agli altri: persona (nome, cognome, foto) o attività (nome commerciale, logo). Migrazione 0057. */
export type IdentityRow = {
  full_name: string;
  avatar_path?: string | null;
  trade_name?: string | null;
  logo_path?: string | null;
  display_as?: string | null;
};

export type Identity = {
  /** Il nome da mostrare. */
  name: string;
  /** Il percorso dell'immagine (foto in «avatars» o logo in «logos»). */
  path: string | null;
  /** True se l'immagine è un logo. */
  logo: boolean;
  /** Il nome della persona dietro l'attività, per la riga piccola; vuoto se appare come persona. */
  person: string;
};

export function identityOf(row: IdentityRow | null | undefined): Identity {
  if (!row) return { name: '', path: null, logo: false, person: '' };
  if (row.display_as === 'business' && row.trade_name) return { name: row.trade_name, path: row.logo_path ?? null, logo: true, person: row.full_name };
  return { name: row.full_name, path: row.avatar_path ?? null, logo: false, person: '' };
}

/** Nome breve per frasi e riquadri: il primo nome di una persona, ma il nome commerciale per intero. */
export const shortName = (name: string, logo: boolean): string => (logo ? name : name.trim().split(/\s+/)[0] ?? '');
