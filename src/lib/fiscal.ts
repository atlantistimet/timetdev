import { supabase } from '@/lib/supabase';
import { loadMyPrivate } from '@/lib/my-private';

// Profilo fiscale del venditore (migrazione 0041). Le scelte stanno su `profiles`, i dati personali su `seller_tax_info`
// (letti e scritti solo dal venditore). Il database rifiuta le combinazioni sbagliate: qui le stesse regole servono
// a guidare la compilazione e a dare errori comprensibili.

export type SellerSubject = 'privato_occasionale' | 'professionista' | 'impresa_individuale' | 'societa' | 'associazione';
export type TaxRegime = 'nessuno' | 'forfettario' | 'ordinario' | 'vantaggio' | 'regime_398';
export type EntityKind = 'asd_ssd' | 'ets' | 'culturale' | 'altro';
export type DocType = 'fattura' | 'fattura_extra_sdi' | 'documento_commerciale' | 'ricevuta_occasionale';

export const SUBJECTS: SellerSubject[] = ['privato_occasionale', 'professionista', 'impresa_individuale', 'societa', 'associazione'];
export const ENTITY_KINDS: EntityKind[] = ['asd_ssd', 'ets', 'culturale', 'altro'];
export const VAT_RATES = [22, 10, 5, 4, 0] as const;

export type FiscalForm = {
  subject: SellerSubject | null;
  regime: TaxRegime | null;
  vatRate: number | null;
  vatNature: string;
  sanitary: boolean;
  entityKind: EntityKind | null;
  declared: boolean;
  firstName: string;
  lastName: string;
  birthDate: string;
  phone: string;
  taxCode: string;
  line1: string;
  city: string;
  postalCode: string;
  province: string;
  legalName: string;
  /** Nome commerciale (insegna), facoltativo: sta su profiles.trade_name e si mostra sul profilo pubblico. */
  tradeName: string;
  entityTaxCode: string;
  registryNumber: string;
  vatNumber: string;
  invoiceBy: 'sdi' | 'pec';
  sdiCode: string;
  pec: string;
  repFirstName: string;
  repLastName: string;
  repTaxCode: string;
  repBirthDate: string;
};

export const EMPTY_FORM: FiscalForm = {
  subject: null, regime: null, vatRate: null, vatNature: '', sanitary: false, entityKind: null, declared: false,
  firstName: '', lastName: '', birthDate: '', phone: '', taxCode: '', line1: '', city: '', postalCode: '', province: '',
  legalName: '', tradeName: '', entityTaxCode: '', registryNumber: '', vatNumber: '', invoiceBy: 'sdi', sdiCode: '', pec: '',
  repFirstName: '', repLastName: '', repTaxCode: '', repBirthDate: '',
};

export const isEntity = (s: SellerSubject | null) => s === 'societa' || s === 'associazione';

/** Regimi tra cui scegliere per ciascun tipo di venditore (vuoto = nessuna scelta). */
export function regimesFor(s: SellerSubject | null): TaxRegime[] {
  if (s === 'professionista' || s === 'impresa_individuale') return ['forfettario', 'ordinario', 'vantaggio'];
  if (s === 'associazione') return ['ordinario', 'regime_398', 'forfettario'];
  return [];
}

/** Regime implicito quando non c'è scelta. */
function forcedRegime(s: SellerSubject | null): TaxRegime | null {
  if (s === 'privato_occasionale') return 'nessuno';
  if (s === 'societa') return 'ordinario';
  return null;
}

/** Il form dopo aver cambiato tipo di venditore: azzera le scelte che non valgono più. */
export function withSubject(f: FiscalForm, s: SellerSubject): FiscalForm {
  if (f.subject === s) return f;
  const regime = forcedRegime(s) ?? (regimesFor(s).includes(f.regime as TaxRegime) ? f.regime : null);
  return {
    ...f,
    subject: s,
    regime,
    vatRate: regime === 'ordinario' ? f.vatRate ?? 22 : null,
    sanitary: s === 'professionista' ? f.sanitary : false,
    entityKind: s === 'associazione' ? f.entityKind : null,
    declared: s === 'associazione' ? f.declared : false,
  };
}

export function withRegime(f: FiscalForm, r: TaxRegime): FiscalForm {
  return { ...f, regime: r, vatRate: r === 'ordinario' ? f.vatRate ?? 22 : null };
}

/** Serve la partita IVA? (le associazioni possono non averla) */
export const needsVat = (s: SellerSubject | null) => s === 'professionista' || s === 'impresa_individuale' || s === 'societa';
/** Il passo «Partita IVA e fatture» compare per tutti tranne i privati. */
export const hasInvoiceStep = (s: SellerSubject | null) => s !== null && s !== 'privato_occasionale';

/** Aliquota da usare nel riquadro prezzo: 0 se il venditore non applica IVA (o non ha ancora il profilo). */
export function vatRateForPricing(f: Pick<FiscalForm, 'regime' | 'vatRate'>): number {
  return f.regime === 'ordinario' && f.vatRate ? f.vatRate : 0;
}

/** Specchio di `seller_fiscal_profile` (solo per mostrarlo; il valore che conta lo calcola il server). */
export function derived(f: FiscalForm): { docType: DocType; withholding: boolean } | null {
  if (!f.subject) return null;
  const docType: DocType =
    f.subject === 'privato_occasionale' ? 'ricevuta_occasionale'
    : f.subject === 'impresa_individuale' ? 'documento_commerciale'
    : f.subject === 'professionista' && f.sanitary ? 'fattura_extra_sdi'
    : 'fattura';
  const withholding = f.subject === 'privato_occasionale' || (f.subject === 'professionista' && f.regime === 'ordinario');
  return { docType, withholding };
}

// ------------------------------------------------------------------------------------------------
// Controlli (stesse regole dei vincoli del database). Restituiscono la chiave di testo dell'errore.
// ------------------------------------------------------------------------------------------------
const up = (s: string) => s.trim().toUpperCase().replace(/\s+/g, '');
const isAdult = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  const limit = new Date();
  limit.setUTCFullYear(limit.getUTCFullYear() - 18);
  return d <= limit;
};

export type FieldErrors = Partial<Record<keyof FiscalForm, string>>;

export function checkChoice(f: FiscalForm): string | null {
  if (!f.subject) return 'fiscal.err.subject';
  if (f.subject === 'associazione' && !f.entityKind) return 'fiscal.err.entityKind';
  if (!f.regime) return 'fiscal.err.regime';
  if (f.regime === 'ordinario' && f.vatRate === null) return 'fiscal.err.vatRate';
  if (f.vatRate === 0 && !f.vatNature.trim()) return 'fiscal.err.vatNature';
  if (f.subject === 'associazione' && !f.declared) return 'fiscal.err.declared';
  return null;
}

export function checkData(f: FiscalForm): FieldErrors {
  const e: FieldErrors = {};
  const req = (k: keyof FiscalForm) => {
    if (!String(f[k]).trim()) e[k] = 'fiscal.err.required';
  };
  if (isEntity(f.subject)) {
    req('legalName');
    if (!/^[A-Z0-9]{11,16}$/.test(up(f.entityTaxCode))) e.entityTaxCode = 'fiscal.err.entityTaxCode';
    req('repFirstName');
    req('repLastName');
    if (!/^[A-Z0-9]{16}$/.test(up(f.repTaxCode))) e.repTaxCode = 'fiscal.err.taxCode';
    if (!isAdult(f.repBirthDate)) e.repBirthDate = 'fiscal.err.birthDate';
  } else {
    req('firstName');
    req('lastName');
    if (!/^[A-Z0-9]{16}$/.test(up(f.taxCode))) e.taxCode = 'fiscal.err.taxCode';
    if (!isAdult(f.birthDate)) e.birthDate = 'fiscal.err.birthDate';
  }
  if (f.phone.replace(/[^\d]/g, '').length < 8) e.phone = 'fiscal.err.phone';
  req('line1');
  req('city');
  if (!/^\d{5}$/.test(f.postalCode.trim())) e.postalCode = 'fiscal.err.postalCode';
  if (!/^[A-Z]{2}$/.test(up(f.province))) e.province = 'fiscal.err.province';
  return e;
}

export function checkInvoices(f: FiscalForm): FieldErrors {
  const e: FieldErrors = {};
  const vat = f.vatNumber.replace(/\s+/g, '');
  if (needsVat(f.subject) || vat) {
    if (!/^\d{11}$/.test(vat)) e.vatNumber = 'fiscal.err.vatNumber';
    if (f.invoiceBy === 'sdi' && !/^[A-Z0-9]{6,7}$/.test(up(f.sdiCode))) e.sdiCode = 'fiscal.err.sdiCode';
    if (f.invoiceBy === 'pec' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.pec.trim())) e.pec = 'fiscal.err.pec';
  }
  return e;
}

// ------------------------------------------------------------------------------------------------
// Lettura e salvataggio
// ------------------------------------------------------------------------------------------------
type ProfileRow = {
  seller_subject: SellerSubject | null;
  tax_regime: TaxRegime | null;
  vat_rate: number | string | null;
  vat_nature: string | null;
  sanitary_to_individuals: boolean;
  entity_kind: EntityKind | null;
};

const s = (v: string | null | undefined) => v ?? '';

export async function loadFiscal(userId: string): Promise<{ form: FiscalForm | null; errorKey: string | null }> {
  // le scelte fiscali sono colonne private del profilo: si leggono con my_profile_private() (solo le proprie)
  const [p, t, pub] = await Promise.all([loadMyPrivate(), supabase.from('seller_tax_info').select('*').eq('seller_id', userId).maybeSingle(), supabase.from('profiles').select('trade_name').eq('id', userId).maybeSingle()]);
  if (p.error || t.error || pub.error) return { form: null, errorKey: 'errors.generic' };
  const pr = p.data as ProfileRow | null;
  const ti = (t.data ?? {}) as Record<string, string | null>;
  return {
    form: {
      subject: pr?.seller_subject ?? null,
      regime: pr?.tax_regime ?? null,
      vatRate: pr?.vat_rate === null || pr?.vat_rate === undefined ? null : Number(pr.vat_rate),
      vatNature: s(pr?.vat_nature),
      sanitary: pr?.sanitary_to_individuals ?? false,
      entityKind: pr?.entity_kind ?? null,
      declared: !!ti.third_party_declared_at,
      firstName: s(ti.first_name), lastName: s(ti.last_name), birthDate: s(ti.birth_date), phone: s(ti.phone),
      taxCode: s(ti.tax_code), line1: s(ti.address_line1), city: s(ti.address_city), postalCode: s(ti.address_postal_code),
      province: s(ti.address_province), legalName: s(ti.legal_name), tradeName: s((pub.data as { trade_name: string | null } | null)?.trade_name), entityTaxCode: s(ti.entity_tax_code),
      registryNumber: s(ti.registry_number), vatNumber: s(ti.vat_number), invoiceBy: ti.pec && !ti.sdi_code ? 'pec' : 'sdi',
      sdiCode: s(ti.sdi_code), pec: s(ti.pec), repFirstName: s(ti.rep_first_name), repLastName: s(ti.rep_last_name),
      repTaxCode: s(ti.rep_tax_code), repBirthDate: s(ti.rep_birth_date),
    },
    errorKey: null,
  };
}

/** Aliquota IVA di chi è entrato (il venditore), per il riquadro prezzo (0 senza profilo o senza IVA). */
export async function loadVatRate(): Promise<number> {
  const { data } = await loadMyPrivate();
  const regime = (data?.tax_regime ?? null) as TaxRegime | null;
  return vatRateForPricing({ regime, vatRate: data?.vat_rate === null || data?.vat_rate === undefined ? null : Number(data.vat_rate) });
}

export async function isFiscalComplete(userId: string): Promise<boolean> {
  const { data } = await supabase.rpc('seller_fiscal_complete', { p_seller: userId });
  return data === true;
}

const nn = (v: string) => (v.trim() ? v.trim() : null);
const nu = (v: string) => (up(v) ? up(v) : null);

/** Salva il profilo. La dichiarazione dell'associazione prende la data del salvataggio, in cui l'ente la conferma. */
export async function saveFiscal(userId: string, f: FiscalForm): Promise<string | null> {
  const entity = isEntity(f.subject);
  const trade = f.subject === 'privato_occasionale' ? null : nn(f.tradeName);
  if (trade && (trade.length < 2 || trade.length > 80)) return 'profileEdit.errors.tradeName';
  const vatOn = hasInvoiceStep(f.subject) && (needsVat(f.subject) || f.vatNumber.trim() !== '');
  const tax = {
    seller_id: userId,
    first_name: entity ? null : nn(f.firstName),
    last_name: entity ? null : nn(f.lastName),
    birth_date: entity ? null : nn(f.birthDate),
    tax_code: entity ? null : nu(f.taxCode),
    phone: nn(f.phone),
    address_line1: nn(f.line1),
    address_city: nn(f.city),
    address_postal_code: nn(f.postalCode),
    address_province: nu(f.province),
    country: 'IT',
    legal_name: entity ? nn(f.legalName) : null,
    entity_tax_code: entity ? nu(f.entityTaxCode) : null,
    registry_number: entity ? nn(f.registryNumber) : null,
    rep_first_name: entity ? nn(f.repFirstName) : null,
    rep_last_name: entity ? nn(f.repLastName) : null,
    rep_tax_code: entity ? nu(f.repTaxCode) : null,
    rep_birth_date: entity ? nn(f.repBirthDate) : null,
    vat_number: vatOn ? f.vatNumber.replace(/\s+/g, '') : null,
    sdi_code: vatOn && f.invoiceBy === 'sdi' ? nu(f.sdiCode) : null,
    pec: vatOn && f.invoiceBy === 'pec' ? nn(f.pec) : null,
    third_party_declared_at: f.subject === 'associazione' && f.declared ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  };
  const { error: te } = await supabase.from('seller_tax_info').upsert(tax, { onConflict: 'seller_id' });
  if (te) return 'errors.generic';
  const { error: pe } = await supabase
    .from('profiles')
    .update({
      seller_subject: f.subject,
      tax_regime: f.regime,
      vat_rate: f.regime === 'ordinario' ? f.vatRate : null,
      vat_nature: f.regime === 'ordinario' && f.vatRate === 0 ? nn(f.vatNature) : null,
      sanitary_to_individuals: f.subject === 'professionista' ? f.sanitary : false,
      entity_kind: f.subject === 'associazione' ? f.entityKind : null,
      trade_name: trade,
    })
    .eq('id', userId);
  return pe ? 'errors.generic' : null;
}
