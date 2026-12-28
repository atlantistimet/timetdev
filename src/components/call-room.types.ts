import type { ReactNode } from 'react';

export type CallRoomProps = {
  serverUrl: string;
  token: string;
  /** La linea è caduta (non è stato premuto «Chiudi»): la chiamata resta aperta e ci si ricollega. */
  onDisconnected: (reason?: number) => void;
  /** Tasto rosso premuto: chiude la chiamata per tutti. */
  onHangup: () => void;
  /** Aspetto da mockup (solo telefono): chi c'è dall'altra parte e il riquadro dei minuti, che sta tra video e comandi. */
  name?: string;
  avatarPath?: string | null;
  seed?: string;
  myName?: string;
  /** Se c'è, nella barra dei comandi compare «Aggiungi minuti» (solo per chi paga). */
  onAddMinutes?: () => void;
  /** Se false, quando l'altra persona esce si aspetta e basta: la stanza non si chiude da sola (sessioni prenotate). */
  autoClose?: boolean;
  /** Pannello chat/file della chiamata: si apre dal tasto chat della barra. */
  chat?: ReactNode;
  children?: ReactNode;
};
