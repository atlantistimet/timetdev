import type { AddressValue } from '@/lib/geo';

/**
 * Rete di sicurezza per il riempimento automatico: a volte nel campo «Via» arriva l'indirizzo intero.
 * Se contiene un CAP lo divide nei campi; altrimenti ritorna null e il testo resta com'è.
 */
export type AddressParts = { street: string; postalCode: string; city: string; province: string };

export function splitAddress(next: string, prev: string): AddressParts | null {
  // Solo per testo arrivato tutto insieme (riempimento automatico o incolla), non mentre si scrive.
  if (next.length - prev.length < 10) return null;
  const parts = next
    .split(/[,\n;]|\s[-–]\s/)
    .map((p) => p.trim())
    .filter((p) => p && !/^(italia|italy|it)$/i.test(p));
  const text = parts.join(', ').replace(/,?\s+(italia|italy)$/i, '');
  const cap = text.match(/(?:^|[\s,])(\d{5})(?=$|[\s,])/);
  if (!cap || cap.index === undefined) return null;
  let street = text.slice(0, cap.index).replace(/[,\s]+$/, '');
  let rest = text.slice(cap.index + cap[0].length).replace(/^[,\s]+/, '');
  let province = '';
  const prov = rest.match(/(?:^|[\s,])(?:\(([A-Za-z]{2})\)|([A-Z]{2}))$/);
  if (prov && prov.index !== undefined) {
    province = (prov[1] ?? prov[2]).toUpperCase();
    rest = rest.slice(0, prov.index).replace(/[,\s]+$/, '');
  }
  let city = rest.split(',')[0].trim();
  // Ordine «via, città, CAP»: la città è l'ultimo pezzo prima del CAP.
  if (!city) {
    const before = street.split(',').map((p) => p.trim());
    if (before.length > 1) {
      city = before.pop() ?? '';
      street = before.join(', ');
    }
  }
  if (!street || !city) return null;
  return { street, postalCode: cap[1], city, province };
}

/** «Via Roma 14» o «Via Roma, 14/B» → via e civico. Se non c'è un civico in fondo, il civico resta vuoto. */
export function splitStreetNumber(text: string): { street: string; number: string } {
  const m = text.trim().match(/^(.*?\S)[,\s]+(\d+\s?[A-Za-z]?(?:[\/-]\w+)?)$/);
  return m ? { street: m[1].replace(/[,\s]+$/, ''), number: m[2].replace(/\s+/g, '') } : { street: text.trim(), number: '' };
}

/** True se l'indirizzo ha tutti i campi che servono (il civico si scrive «snc» se manca). */
export const addressComplete = (a: AddressValue): boolean => !!(a.street.trim() && a.number.trim() && /^\d{5}$/.test(a.postal_code.trim()) && a.city.trim() && /^[A-Za-z]{2}$/.test(a.province.trim()));

/** «Via Roma 14, 47521 Cesena (FC)» */
export const formatAddress = (a: AddressValue): string => `${a.street.trim()} ${a.number.trim()}, ${a.postal_code.trim()} ${a.city.trim()} (${a.province.trim().toUpperCase()})`.replace(/\s+/g, ' ');

