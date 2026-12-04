// Indirizzi pubblici dei profili (decisione dei Team, v6): persone su timeet.world/<handle>, Team su timeet.world/team/<handle>.
// /u/<handle> resta come rimando per i link già condivisi.
// I nomi qui sotto non possono diventare nomi utente perché sono (o saranno) pagine del sito: la stessa lista è nel
// database (migrazione 0047, funzione handle_reserved). Se ne aggiungi una, aggiungila in entrambi i posti.
export const RESERVED_HANDLES: ReadonlySet<string> = new Set([
  'team', 'teams', 'org', 'orgs', 'company', 'u', 's', 'o', 'p', 'api', 'app', 'admin', 'help', 'support',
  'login', 'logout', 'signin', 'signup', 'register', 'welcome', 'adult', 'legal', 'privacy', 'terms', 'about',
  'checkin', 'service', 'services', 'offer', 'offers', 'post', 'posts', 'slot', 'slots', 'call', 'chat', 'session',
  'seller', 'profile', 'messages', 'bookings', 'book', 'earnings', 'availability', 'blocked', 'connections',
  'notifications', 'policies', 'settings', 'explore', 'search', 'home', 'index', 'stripe', 'onboarding',
  'timeet', 'www', 'mail', 'assets', '_expo', 'favicon.ico', 'robots.txt', 'sitemap.xml', 'user', 'users',
]);

export const isReservedHandle = (handle: string): boolean => RESERVED_HANDLES.has(handle.trim().toLowerCase());

/** Indirizzo pubblico del profilo, da condividere. */
export const profileUrl = (handle: string): string => `https://timeet.world/${handle}`;
