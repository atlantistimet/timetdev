import { Platform } from 'react-native';
import * as Linking from 'expo-linking';
import { isReservedHandle } from '@/lib/handles';

// Chi apre un link dell'app (es. /s/<codice>) senza essere entrato viene portato al login: qui ricordiamo dove voleva andare,
// per riportarlo lì appena ha accesso.
const SHAREABLE = /^\/(s|u|service|p|o|checkin)\/[^/?#]+/;
// profilo pubblico: timeet.world/<handle> (un solo pezzo, non una pagina del sito)
const PROFILE = /^\/([a-z0-9_.]{3,30})$/;
let pending: string | null = null;

const remember = (path: string | null | undefined) => {
  if (!path) return;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const profile = PROFILE.exec(normalized);
  if (SHAREABLE.test(normalized) || (profile && !isReservedHandle(profile[1]))) pending = normalized;
};

/** Da chiamare prima di mandare al login o alla registrazione: dopo l'accesso si torna qui. */
export const rememberPendingPath = (path: string) => remember(path);

// Sul web l'indirizzo iniziale è quello della pagina; sul telefono arriva dal collegamento che ha aperto l'app.
if (Platform.OS === 'web' && typeof window !== 'undefined') {
  remember(window.location.pathname);
} else {
  Linking.getInitialURL()
    .then((url) => remember(url ? Linking.parse(url).path : null))
    .catch(() => {});
}
Linking.addEventListener('url', ({ url }) => remember(Linking.parse(url).path));

export const takePendingPath = (): string | null => {
  const path = pending;
  pending = null;
  return path;
};
