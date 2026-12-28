/**
 * Indirizzi e comuni: suggerimenti da Photon (dati OpenStreetMap, https://photon.komoot.io). Nessuna chiave.
 * Photon è un servizio pubblico a uso ragionevole: si chiama solo mentre si scrive, con una pausa tra una lettera e l'altra.
 * La verifica della distanza non passa da qui: la fa il server (supabase/functions/_shared/geo.ts).
 */
export type AddressValue = { street: string; number: string; postal_code: string; city: string; province: string };
export const EMPTY_ADDRESS: AddressValue = { street: '', number: '', postal_code: '', city: '', province: '' };

export type AddressSuggestion = AddressValue & { label: string; lat: number; lng: number };
export type CitySuggestion = { city: string; province: string; label: string; lat: number; lng: number };

const PROVINCES: [string, string][] = [
  ['Agrigento', 'AG'],
  ['Alessandria', 'AL'],
  ['Ancona', 'AN'],
  ['Aosta', 'AO'],
  ['Arezzo', 'AR'],
  ['Ascoli Piceno', 'AP'],
  ['Asti', 'AT'],
  ['Avellino', 'AV'],
  ['Bari', 'BA'],
  ['Barletta-Andria-Trani', 'BT'],
  ['Belluno', 'BL'],
  ['Benevento', 'BN'],
  ['Bergamo', 'BG'],
  ['Biella', 'BI'],
  ['Bologna', 'BO'],
  ['Bolzano', 'BZ'],
  ['Brescia', 'BS'],
  ['Brindisi', 'BR'],
  ['Cagliari', 'CA'],
  ['Caltanissetta', 'CL'],
  ['Campobasso', 'CB'],
  ['Caserta', 'CE'],
  ['Catania', 'CT'],
  ['Catanzaro', 'CZ'],
  ['Chieti', 'CH'],
  ['Como', 'CO'],
  ['Cosenza', 'CS'],
  ['Cremona', 'CR'],
  ['Crotone', 'KR'],
  ['Cuneo', 'CN'],
  ['Enna', 'EN'],
  ['Fermo', 'FM'],
  ['Ferrara', 'FE'],
  ['Firenze', 'FI'],
  ['Foggia', 'FG'],
  ['Forlì-Cesena', 'FC'],
  ['Frosinone', 'FR'],
  ['Genova', 'GE'],
  ['Gorizia', 'GO'],
  ['Grosseto', 'GR'],
  ['Imperia', 'IM'],
  ['Isernia', 'IS'],
  ['La Spezia', 'SP'],
  ["L'Aquila", 'AQ'],
  ['Latina', 'LT'],
  ['Lecce', 'LE'],
  ['Lecco', 'LC'],
  ['Livorno', 'LI'],
  ['Lodi', 'LO'],
  ['Lucca', 'LU'],
  ['Macerata', 'MC'],
  ['Mantova', 'MN'],
  ['Massa-Carrara', 'MS'],
  ['Matera', 'MT'],
  ['Messina', 'ME'],
  ['Milano', 'MI'],
  ['Modena', 'MO'],
  ['Monza e della Brianza', 'MB'],
  ['Napoli', 'NA'],
  ['Novara', 'NO'],
  ['Nuoro', 'NU'],
  ['Oristano', 'OR'],
  ['Padova', 'PD'],
  ['Palermo', 'PA'],
  ['Parma', 'PR'],
  ['Pavia', 'PV'],
  ['Perugia', 'PG'],
  ['Pesaro e Urbino', 'PU'],
  ['Pescara', 'PE'],
  ['Piacenza', 'PC'],
  ['Pisa', 'PI'],
  ['Pistoia', 'PT'],
  ['Pordenone', 'PN'],
  ['Potenza', 'PZ'],
  ['Prato', 'PO'],
  ['Ragusa', 'RG'],
  ['Ravenna', 'RA'],
  ['Reggio Calabria', 'RC'],
  ['Reggio Emilia', 'RE'],
  ['Rieti', 'RI'],
  ['Rimini', 'RN'],
  ['Roma', 'RM'],
  ['Rovigo', 'RO'],
  ['Salerno', 'SA'],
  ['Sassari', 'SS'],
  ['Savona', 'SV'],
  ['Siena', 'SI'],
  ['Siracusa', 'SR'],
  ['Sondrio', 'SO'],
  ['Sud Sardegna', 'SU'],
  ['Taranto', 'TA'],
  ['Teramo', 'TE'],
  ['Terni', 'TR'],
  ['Torino', 'TO'],
  ['Trapani', 'TP'],
  ['Trento', 'TN'],
  ['Treviso', 'TV'],
  ['Trieste', 'TS'],
  ['Udine', 'UD'],
  ['Varese', 'VA'],
  ['Venezia', 'VE'],
  ['Verbano-Cusio-Ossola', 'VB'],
  ['Vercelli', 'VC'],
  ['Verona', 'VR'],
  ['Vibo Valentia', 'VV'],
  ['Vicenza', 'VI'],
  ['Viterbo', 'VT'],
];

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^(citta metropolitana di|provincia autonoma di|provincia di|libero consorzio comunale di)\s+/, '')
    .replace(/[^a-z]+/g, ' ')
    .trim();
const BY_NAME = new Map(PROVINCES.map(([name, code]) => [norm(name), code]));
BY_NAME.set('roma capitale', 'RM');
BY_NAME.set('bolzano bozen', 'BZ');
BY_NAME.set('sudtirol', 'BZ');
BY_NAME.set('valle d aosta', 'AO');
BY_NAME.set('valle d aosta vallee d aoste', 'AO');

/** Sigla di una provincia dal nome (anche «Città metropolitana di Bologna»); vuota se non la conosce. */
export function provinceCode(name: string | null | undefined): string {
  if (!name) return '';
  const k = norm(name);
  return BY_NAME.get(k) ?? PROVINCES.find(([n]) => norm(n) === k.split(' ').slice(-1)[0])?.[1] ?? '';
}

const PHOTON = 'https://photon.komoot.io/api/';
const ITALY = '6.6,35.4,18.8,47.1';

type PhotonFeature = { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> };

async function photon(q: string, layers: string[], signal?: AbortSignal): Promise<PhotonFeature[]> {
  const params = new URLSearchParams({ q, limit: '6', bbox: ITALY });
  for (const l of layers) params.append('layer', l);
  try {
    const res = await fetch(`${PHOTON}?${params.toString()}`, { signal });
    if (!res.ok) return [];
    const json = (await res.json()) as { features?: PhotonFeature[] };
    return (json.features ?? []).filter((f) => f.properties.countrycode === 'IT' || !f.properties.countrycode);
  } catch {
    return [];
  }
}

/** Indirizzi suggeriti mentre si scrive «via, civico, città»: ogni risultato riempie tutti i campi. */
export async function suggestAddresses(query: string, signal?: AbortSignal): Promise<AddressSuggestion[]> {
  const features = await photon(query, ['house', 'street'], signal);
  const out: AddressSuggestion[] = [];
  for (const f of features) {
    const p = f.properties;
    const street = p.street ?? p.name ?? '';
    const city = p.city ?? p.town ?? p.village ?? p.locality ?? p.district ?? '';
    if (!street || !city) continue;
    const s: AddressSuggestion = {
      street,
      number: p.housenumber ?? '',
      postal_code: p.postcode ?? '',
      city,
      province: provinceCode(p.county ?? p.state),
      label: '',
      lat: f.geometry.coordinates[1],
      lng: f.geometry.coordinates[0],
    };
    s.label = `${s.street}${s.number ? ` ${s.number}` : ''}, ${[s.postal_code, s.city, s.province].filter(Boolean).join(' ')}`;
    if (!out.some((x) => x.label === s.label)) out.push(s);
  }
  return out;
}

/** Comuni suggeriti mentre si scrive: servono come centro dell'area a domicilio. */
export async function suggestCities(query: string, signal?: AbortSignal): Promise<CitySuggestion[]> {
  const features = await photon(query, ['city'], signal);
  const out: CitySuggestion[] = [];
  for (const f of features) {
    const p = f.properties;
    const city = p.name ?? p.city ?? '';
    if (!city) continue;
    const province = provinceCode(p.county ?? p.state);
    const label = `${city}${province ? ` (${province})` : ''}`;
    if (!out.some((x) => x.label === label)) out.push({ city, province, label, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] });
  }
  return out;
}

/** Distanza in linea d'aria tra due punti, in chilometri. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
