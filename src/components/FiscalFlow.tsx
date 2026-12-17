import { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, TextInput, View, type KeyboardTypeOptions, type TextInputProps } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { splitAddress } from '@/lib/address';
import { ErrorText, LoadingView, Screen } from '@/components/ui';
import {
  checkChoice, checkData, checkInvoices, derived, ENTITY_KINDS, EMPTY_FORM, hasInvoiceStep, isEntity, loadFiscal, needsVat,
  regimesFor, saveFiscal, SUBJECTS, VAT_RATES, withRegime, withSubject,
  type EntityKind, type FieldErrors, type FiscalForm, type SellerSubject,
} from '@/lib/fiscal';
import { loadSellerAccount, openStripeOnboarding, requestOnboardingUrl } from '@/lib/seller';
import { fonts, radius, type Theme, useTheme } from '@/theme';

type Step = 'subject' | 'regime' | 'data' | 'invoices' | 'summary';

const SUBJECT_ICON: Record<SellerSubject, keyof typeof Ionicons.glyphMap> = {
  privato_occasionale: 'person-outline',
  professionista: 'briefcase-outline',
  impresa_individuale: 'storefront-outline',
  societa: 'business-outline',
  associazione: 'people-outline',
};
const ENTITY_ICON: Record<EntityKind, keyof typeof Ionicons.glyphMap> = {
  asd_ssd: 'football-outline',
  ets: 'heart-outline',
  culturale: 'color-palette-outline',
  altro: 'library-outline',
};

/** «Prima di vendere»: come vendi, regime e IVA, dati anagrafici, dove ricevere le fatture di Timeet, poi Stripe. */
export function FiscalFlow({ userId }: { userId: string | null }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [form, setForm] = useState<FiscalForm | null>(null);
  // registrazione su Stripe finita (i dati sono stati inviati): solo allora l'ultimo passo salva e basta
  const [stripeDone, setStripeDone] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void Promise.all([loadFiscal(userId), loadSellerAccount(userId)]).then(([f, a]) => {
      if (!alive) return;
      setForm(f.form ?? EMPTY_FORM);
      setStripeDone(!!a.account?.details_submitted);
      if (f.errorKey) setErrorKey(f.errorKey);
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  if (!form || !userId) return <LoadingView />;

  const steps: Step[] = ['subject'];
  if (form.subject !== 'privato_occasionale') steps.push('regime');
  steps.push('data');
  if (hasInvoiceStep(form.subject)) steps.push('invoices');
  steps.push('summary');
  const idx = Math.min(stepIdx, steps.length - 1);
  const step = steps[idx];

  const set = (patch: Partial<FiscalForm>) => {
    setForm({ ...form, ...patch });
    setErrorKey(null);
    if (Object.keys(patch).some((k) => k in fieldErrors)) setFieldErrors({});
  };

  const back = () => {
    setErrorKey(null);
    setFieldErrors({});
    if (idx > 0) setStepIdx(idx - 1);
    else if (router.canGoBack()) router.back();
    else router.replace('/seller');
  };

  const next = async () => {
    setErrorKey(null);
    if (step === 'subject' && !form.subject) return setErrorKey('fiscal.err.subject');
    if (step === 'regime') {
      const e = checkChoice(form);
      if (e) return setErrorKey(e);
    }
    if (step === 'data' || step === 'invoices') {
      const e = step === 'data' ? checkData(form) : checkInvoices(form);
      setFieldErrors(e);
      if (Object.keys(e).length) return setErrorKey('fiscal.err.fields');
    }
    if (step !== 'summary') {
      setStepIdx(idx + 1);
      return;
    }
    setBusy(true);
    const saveError = await saveFiscal(userId, form);
    if (saveError) {
      setBusy(false);
      return setErrorKey(saveError);
    }
    if (stripeDone) {
      setBusy(false);
      if (router.canGoBack()) router.back();
      else router.replace('/seller');
      return;
    }
    const { url, errorKey: linkError } = await requestOnboardingUrl();
    setBusy(false);
    if (url) openStripeOnboarding(url);
    else setErrorKey(linkError);
  };

  const err = (k: keyof FiscalForm) => (fieldErrors[k] ? t(fieldErrors[k] as string) : null);
  const d = derived(form);

  const footer = (
    <View style={{ gap: 8 }}>
      {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void next()}
        style={[styles.cta, { backgroundColor: step === 'summary' && !stripeDone ? theme.accent : theme.ink, opacity: busy ? 0.6 : 1 }]}
      >
        <Text style={[styles.ctaText, { color: step === 'summary' && !stripeDone ? theme.onAccent : theme.inkOn }]}>
          {step !== 'summary' ? t('fiscal.continue') : stripeDone ? t('fiscal.save') : t('fiscal.openStripe')}
        </Text>
        {step === 'summary' && !stripeDone ? <Ionicons name="open-outline" size={18} color={theme.onAccent} /> : null}
      </Pressable>
    </View>
  );

  return (
    <Screen footer={footer}>
      <View style={styles.stack}>
        <View style={styles.top}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={back} style={[styles.round44, { backgroundColor: theme.surface }]}>
            <Ionicons name="chevron-back" size={22} color={theme.ink} />
          </Pressable>
          <View style={styles.dots}>
            {steps.map((s, i) => (
              <View key={s} style={[styles.dot, i === idx ? { width: 26, backgroundColor: theme.ink } : { width: 8, backgroundColor: i < idx ? theme.ink : theme.fill }]} />
            ))}
          </View>
        </View>

        {step === 'subject' ? (
          <>
            <View style={styles.head}>
              <Text style={[styles.h1, { color: theme.text }]}>{t('fiscal.subjectTitle')}</Text>
              <Text style={[styles.sub, { color: theme.muted }]}>{t('fiscal.subjectSub')}</Text>
            </View>
            <View style={styles.list} accessibilityRole="radiogroup">
              {SUBJECTS.map((s) => (
                <Option key={s} theme={theme} on={form.subject === s} icon={SUBJECT_ICON[s]} title={t(`fiscal.subject.${s}`)} sub={t(`fiscal.subjectSubs.${s}`)} onPress={() => setForm(withSubject(form, s))} />
              ))}
            </View>
          </>
        ) : null}

        {step === 'regime' ? (
          <>
            <Text style={[styles.h1, { color: theme.text }]}>{form.subject === 'associazione' ? t('fiscal.entityTitle') : t('fiscal.regimeTitle')}</Text>
            {form.subject === 'associazione' ? (
              <View style={styles.list} accessibilityRole="radiogroup">
                {ENTITY_KINDS.map((k) => (
                  <Option key={k} theme={theme} on={form.entityKind === k} icon={ENTITY_ICON[k]} title={t(`fiscal.entity.${k}`)} sub={t(`fiscal.entitySubs.${k}`)} onPress={() => set({ entityKind: k })} />
                ))}
              </View>
            ) : null}
            {regimesFor(form.subject).length ? (
              <View style={[styles.card, { backgroundColor: theme.surface }]}>
                <Text style={[styles.label, { color: theme.muted }]}>{t('fiscal.regimeLabel')}</Text>
                <View style={styles.chips}>
                  {regimesFor(form.subject).map((r) => (
                    <Chip key={r} theme={theme} on={form.regime === r} label={t(`fiscal.regime.${r}`)} onPress={() => setForm(withRegime(form, r))} />
                  ))}
                </View>
              </View>
            ) : null}
            {form.regime === 'ordinario' ? (
              <View style={[styles.card, { backgroundColor: theme.surface }]}>
                <Text style={[styles.label, { color: theme.muted }]}>{t('fiscal.vatLabel')}</Text>
                <View style={styles.chips}>
                  {VAT_RATES.map((r) => (
                    <Chip key={r} theme={theme} on={form.vatRate === r} label={r === 0 ? t('fiscal.vatExempt') : `${r}%`} onPress={() => set({ vatRate: r })} />
                  ))}
                </View>
                {form.vatRate === 0 ? (
                  <Field theme={theme} label={t('fiscal.vatNature')} value={form.vatNature} onChangeText={(v) => set({ vatNature: v })} placeholder="N4" autoCapitalize="characters" />
                ) : (
                  <Text style={[styles.hint, { color: theme.muted }]}>{t('fiscal.vatExemptHint')}</Text>
                )}
              </View>
            ) : null}
            {form.subject === 'professionista' ? (
              <View style={[styles.card, styles.switchRow, { backgroundColor: theme.surface }]}>
                <Text style={[styles.body, { color: theme.text, flex: 1 }]}>{t('fiscal.sanitary')}</Text>
                <Switch value={form.sanitary} onValueChange={(v) => set({ sanitary: v })} trackColor={{ true: theme.ink, false: theme.fill }} thumbColor={form.sanitary ? theme.accent : '#FFFFFF'} />
              </View>
            ) : null}
            {form.subject === 'associazione' ? (
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: form.declared }} onPress={() => set({ declared: !form.declared })} style={[styles.card, styles.switchRow, { backgroundColor: theme.surface }]}>
                <View style={[styles.box, { backgroundColor: form.declared ? theme.ink : theme.fill }]}>
                  {form.declared ? <Ionicons name="checkmark" size={16} color={theme.accent} /> : null}
                </View>
                <Text style={[styles.small, { color: theme.text, flex: 1 }]}>{t('fiscal.declare')}</Text>
              </Pressable>
            ) : null}
            {form.regime ? <Note theme={theme} icon="receipt-outline" text={form.regime === 'ordinario' ? t('fiscal.noteOrdinario') : t('fiscal.noteNoVat')} /> : null}
          </>
        ) : null}

        {step === 'data' ? (
          <>
            <View style={styles.head}>
              <Text style={[styles.h1, { color: theme.text }]}>{isEntity(form.subject) ? t('fiscal.entityDataTitle') : t('fiscal.dataTitle')}</Text>
              <Text style={[styles.sub, { color: theme.muted }]}>{t('fiscal.dataSub')}</Text>
            </View>
            {isEntity(form.subject) ? (
              <>
                <View style={[styles.card, styles.fields, { backgroundColor: theme.surface }]}>
                  <Field theme={theme} label={t('fiscal.f.legalName')} value={form.legalName} onChangeText={(v) => set({ legalName: v })} error={err('legalName')} />
                  <Field theme={theme} label={t('fiscal.f.entityTaxCode')} value={form.entityTaxCode} onChangeText={(v) => set({ entityTaxCode: v })} error={err('entityTaxCode')} autoCapitalize="characters" />
                  <Field theme={theme} label={t(form.subject === 'societa' ? 'fiscal.f.registryCompany' : 'fiscal.f.registryEntity')} value={form.registryNumber} onChangeText={(v) => set({ registryNumber: v })} last />
                </View>
                <Text style={[styles.section, { color: theme.muted }]}>{t('fiscal.repTitle')}</Text>
                <View style={[styles.card, styles.fields, { backgroundColor: theme.surface }]}>
                  <View style={styles.two}>
                    <Field half theme={theme} label={t('fiscal.f.firstName')} value={form.repFirstName} onChangeText={(v) => set({ repFirstName: v })} error={err('repFirstName')} autoComplete="given-name" />
                    <Field half theme={theme} label={t('fiscal.f.lastName')} value={form.repLastName} onChangeText={(v) => set({ repLastName: v })} error={err('repLastName')} autoComplete="family-name" />
                  </View>
                  <DateInput theme={theme} label={t('fiscal.f.birthDate')} iso={form.repBirthDate} onChange={(v) => set({ repBirthDate: v })} error={err('repBirthDate')} />
                  <Field theme={theme} label={t('fiscal.f.taxCode')} value={form.repTaxCode} onChangeText={(v) => set({ repTaxCode: v })} error={err('repTaxCode')} autoCapitalize="characters" last />
                </View>
              </>
            ) : (
              <View style={[styles.card, styles.fields, { backgroundColor: theme.surface }]}>
                <View style={styles.two}>
                  <Field half theme={theme} label={t('fiscal.f.firstName')} value={form.firstName} onChangeText={(v) => set({ firstName: v })} error={err('firstName')} autoComplete="given-name" />
                  <Field half theme={theme} label={t('fiscal.f.lastName')} value={form.lastName} onChangeText={(v) => set({ lastName: v })} error={err('lastName')} autoComplete="family-name" />
                </View>
                <DateInput theme={theme} label={t('fiscal.f.birthDate')} iso={form.birthDate} onChange={(v) => set({ birthDate: v })} error={err('birthDate')} />
                <Field theme={theme} label={t('fiscal.f.taxCode')} value={form.taxCode} onChangeText={(v) => set({ taxCode: v })} error={err('taxCode')} autoCapitalize="characters" last />
              </View>
            )}
            {form.subject !== 'privato_occasionale' ? (
              <>
                <View style={[styles.card, styles.fields, { backgroundColor: theme.surface }]}>
                  <Field theme={theme} label={t('fiscal.f.tradeName')} value={form.tradeName} onChangeText={(v) => set({ tradeName: v })} maxLength={80} last />
                </View>
                <Text style={[styles.sub, { color: theme.muted, fontSize: 13 }]}>{t('fiscal.tradeHint')}</Text>
              </>
            ) : null}
            <Text style={[styles.section, { color: theme.muted }]}>{isEntity(form.subject) ? t('fiscal.seatTitle') : t('fiscal.residenceTitle')}</Text>
            <View style={[styles.card, styles.fields, { backgroundColor: theme.surface }]}>
              <Field theme={theme} label={t('fiscal.f.line1')} value={form.line1} onChangeText={(v) => {
                const a = splitAddress(v, form.line1);
                set(a ? { line1: a.street, postalCode: a.postalCode, city: a.city, province: a.province || form.province } : { line1: v });
              }} error={err('line1')} autoComplete="address-line1" textContentType="streetAddressLine1" />
              <Field theme={theme} label={t('fiscal.f.city')} value={form.city} onChangeText={(v) => set({ city: v })} error={err('city')} autoComplete="postal-address-locality" textContentType="addressCity" />
              <View style={styles.two}>
                <Field half theme={theme} label={t('fiscal.f.postalCode')} value={form.postalCode} onChangeText={(v) => set({ postalCode: v })} error={err('postalCode')} keyboardType="number-pad" maxLength={5} autoComplete="postal-code" textContentType="postalCode" />
                <Field half theme={theme} label={t('fiscal.f.province')} value={form.province} onChangeText={(v) => set({ province: v })} error={err('province')} autoCapitalize="characters" maxLength={2} autoComplete="postal-address-region" textContentType="addressState" />
              </View>
              <Field theme={theme} label={t('fiscal.f.phone')} value={form.phone} onChangeText={(v) => set({ phone: v })} error={err('phone')} keyboardType="phone-pad" autoComplete="tel" placeholder="+39" last />
            </View>
          </>
        ) : null}

        {step === 'invoices' ? (
          <>
            <View style={styles.head}>
              <Text style={[styles.h1, { color: theme.text }]}>{t('fiscal.invoicesTitle')}</Text>
              <Text style={[styles.sub, { color: theme.muted }]}>{needsVat(form.subject) ? t('fiscal.invoicesSub') : t('fiscal.invoicesSubOptional')}</Text>
            </View>
            <View style={[styles.card, styles.fields, { backgroundColor: theme.surface }]}>
              <Field theme={theme} label={t('fiscal.f.vatNumber')} value={form.vatNumber} onChangeText={(v) => set({ vatNumber: v })} error={err('vatNumber')} keyboardType="number-pad" maxLength={11} last />
            </View>
            <View style={[styles.seg, { backgroundColor: theme.fill }]} accessibilityRole="radiogroup">
              {(['sdi', 'pec'] as const).map((k) => {
                const on = form.invoiceBy === k;
                return (
                  <Pressable key={k} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => set({ invoiceBy: k })} style={[styles.segBtn, on && { backgroundColor: theme.primary }]}>
                    <Text style={[styles.segText, { color: on ? theme.onPrimary : theme.muted }]} numberOfLines={1}>{t(k === 'sdi' ? 'fiscal.bySdi' : 'fiscal.byPec')}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={[styles.card, styles.fields, { backgroundColor: theme.surface }]}>
              {form.invoiceBy === 'sdi' ? (
                <Field theme={theme} label={t('fiscal.f.sdiCode')} value={form.sdiCode} onChangeText={(v) => set({ sdiCode: v })} error={err('sdiCode')} autoCapitalize="characters" maxLength={7} last />
              ) : (
                <Field theme={theme} label={t('fiscal.f.pec')} value={form.pec} onChangeText={(v) => set({ pec: v })} error={err('pec')} keyboardType="email-address" autoCapitalize="none" last />
              )}
            </View>
            <Note theme={theme} icon="information-circle-outline" text={t('fiscal.sdiHint')} />
          </>
        ) : null}

        {step === 'summary' ? (
          <>
            <Text style={[styles.h1, { color: theme.text }]}>{t('fiscal.summaryTitle')}</Text>
            <View style={[styles.card, { backgroundColor: theme.surface, gap: 0, paddingVertical: 6 }]}>
              <SummaryRow theme={theme} label={t('fiscal.sum.subject')} value={form.subject ? t(`fiscal.subject.${form.subject}`) : ''} />
              {form.subject === 'associazione' && form.entityKind ? <SummaryRow theme={theme} label={t('fiscal.sum.entity')} value={t(`fiscal.entity.${form.entityKind}`)} line /> : null}
              {form.regime && form.regime !== 'nessuno' ? (
                <SummaryRow theme={theme} label={t('fiscal.sum.regime')} value={form.regime === 'ordinario' ? t('fiscal.sum.ordinarioVat', { vat: form.vatRate === 0 ? t('fiscal.vatExempt') : `${form.vatRate}%` }) : t(`fiscal.regime.${form.regime}`)} line />
              ) : null}
              {d ? <SummaryRow theme={theme} label={t('fiscal.sum.doc')} value={t(`fiscal.doc.${d.docType}`)} line /> : null}
              {d ? <SummaryRow theme={theme} label={t('fiscal.sum.withholding')} value={d.withholding ? t('fiscal.sum.withholdingYes') : t('fiscal.sum.withholdingNo')} line /> : null}
              {hasInvoiceStep(form.subject) && form.vatNumber.trim() ? (
                <SummaryRow theme={theme} label={t('fiscal.sum.invoices')} value={form.invoiceBy === 'sdi' ? form.sdiCode.toUpperCase() : form.pec} line />
              ) : null}
            </View>
            {!stripeDone ? (
              <View style={[styles.card, { backgroundColor: theme.surface }]}>
                <Text style={[styles.label, { color: theme.muted }]}>{t('fiscal.stripeLeft')}</Text>
                <Todo theme={theme} icon="id-card-outline" text={t('fiscal.stripeId')} />
                <Todo theme={theme} icon="card-outline" text={t('fiscal.stripeIban')} />
                <Todo theme={theme} icon="checkbox-outline" text={t('fiscal.stripeTerms')} />
              </View>
            ) : (
              <Note theme={theme} icon="information-circle-outline" text={t('fiscal.stripeExisting')} />
            )}
            {d ? <Note theme={theme} icon="document-text-outline" text={t(`fiscal.docHelp.${d.docType}`)} /> : null}
          </>
        ) : null}
      </View>
    </Screen>
  );
}

function Option({ theme, on, icon, title, sub, onPress }: { theme: Theme; on: boolean; icon: keyof typeof Ionicons.glyphMap; title: string; sub: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={onPress} style={[styles.option, { backgroundColor: on ? theme.accent : theme.surface }]}>
      <View style={[styles.optionIcon, { backgroundColor: on ? theme.surface : theme.bg }]}>
        <Ionicons name={icon} size={20} color={theme.ink} />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={[styles.optionTitle, { color: on ? theme.onAccent : theme.text }]} numberOfLines={1}>{title}</Text>
        <Text style={[styles.optionSub, { color: on ? theme.onAccent : theme.muted }]} numberOfLines={2}>{sub}</Text>
      </View>
      <View style={[styles.radio, on ? { borderColor: theme.ink, backgroundColor: theme.ink } : { borderColor: theme.fill }]}>
        {on ? <View style={[styles.radioIn, { backgroundColor: theme.accent }]} /> : null}
      </View>
    </Pressable>
  );
}

function Chip({ theme, on, label, onPress }: { theme: Theme; on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={onPress} style={[styles.chip, { backgroundColor: on ? theme.primary : theme.bg }]}>
      <Text style={[styles.chipText, { color: on ? theme.onPrimary : theme.text }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

type FieldProps = { theme: Theme; label: string; value: string; onChangeText: (v: string) => void; error?: string | null; last?: boolean; half?: boolean; keyboardType?: KeyboardTypeOptions } & Pick<TextInputProps, 'autoCapitalize' | 'autoComplete' | 'textContentType' | 'maxLength' | 'placeholder'>;

function Field({ theme, label, value, onChangeText, error, last, half, ...rest }: FieldProps) {
  return (
    <View style={[styles.field, half && { flex: 1 }, !last && { borderBottomWidth: 1, borderBottomColor: theme.line }]}>
      <Text style={[styles.fieldLabel, { color: error ? theme.danger : theme.muted }]} numberOfLines={1}>{label}</Text>
      <TextInput value={value} onChangeText={onChangeText} accessibilityLabel={label} placeholderTextColor={theme.muted} style={[styles.input, { color: theme.text }]} {...rest} />
      {error ? <Text style={[styles.fieldError, { color: theme.danger }]}>{error}</Text> : null}
    </View>
  );
}

const toDisplay = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
/** GG/MM/AAAA → AAAA-MM-GG (vuoto se la data non è completa o non esiste). */
function toIso(text: string): string {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text.trim());
  if (!m) return '';
  const [dd, mm, yy] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(yy, mm - 1, dd));
  if (d.getUTCFullYear() !== yy || d.getUTCMonth() !== mm - 1 || d.getUTCDate() !== dd) return '';
  return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

/**
 * Data scritta solo con le cifre: le barre si mettono da sole (GG/MM/AAAA). Cancellando subito dopo una barra
 * si toglie anche la cifra prima, così il campo non resta bloccato. Una data incollata con altri separatori va bene.
 */
function maskDate(next: string, prev: string): string {
  const pasted = next.trim().match(/^(\d{1,2})\D+(\d{1,2})\D+(\d{4})$/);
  if (pasted) return `${pasted[1].padStart(2, '0')}/${pasted[2].padStart(2, '0')}/${pasted[3]}`;
  let digits = next.replace(/\D/g, '');
  if (next.length < prev.length && prev.endsWith('/') && digits === prev.replace(/\D/g, '')) digits = digits.slice(0, -1);
  digits = digits.slice(0, 8);
  if (digits.length <= 2) return digits.length === 2 && next.length > prev.length ? `${digits}/` : digits;
  if (digits.length <= 4) {
    const out = `${digits.slice(0, 2)}/${digits.slice(2)}`;
    return digits.length === 4 && next.length > prev.length ? `${out}/` : out;
  }
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

function DateInput({ theme, label, iso, onChange, error }: { theme: Theme; label: string; iso: string; onChange: (iso: string) => void; error?: string | null }) {
  const [text, setText] = useState(() => toDisplay(iso));
  return (
    <Field
      theme={theme}
      label={label}
      value={text}
      onChangeText={(v) => {
        const masked = maskDate(v, text);
        setText(masked);
        onChange(toIso(masked));
      }}
      error={error}
      placeholder="GG/MM/AAAA"
      keyboardType="number-pad"
      autoComplete="birthdate-full"
      textContentType="birthdate"
      maxLength={10}
    />
  );
}

function SummaryRow({ theme, label, value, line }: { theme: Theme; label: string; value: string; line?: boolean }) {
  return (
    <View style={[styles.sumRow, line && { borderTopWidth: 1, borderTopColor: theme.line }]}>
      <Text style={[styles.small, { color: theme.muted }]} numberOfLines={1}>{label}</Text>
      <Text style={[styles.small, { color: theme.text, flexShrink: 1, textAlign: 'right' }]} numberOfLines={2}>{value}</Text>
    </View>
  );
}

function Todo({ theme, icon, text }: { theme: Theme; icon: keyof typeof Ionicons.glyphMap; text: string }) {
  return (
    <View style={styles.todo}>
      <Ionicons name={icon} size={18} color={theme.text} />
      <Text style={[styles.body, { color: theme.text, flex: 1 }]}>{text}</Text>
    </View>
  );
}

function Note({ theme, icon, text }: { theme: Theme; icon: keyof typeof Ionicons.glyphMap; text: string }) {
  return (
    <View style={styles.note}>
      <Ionicons name={icon} size={16} color={theme.muted} style={{ marginTop: 1 }} />
      <Text style={[styles.noteText, { color: theme.muted }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 16 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  round44: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  dot: { height: 8, borderRadius: 4 },
  head: { gap: 8 },
  h1: { fontFamily: fonts.semibold, fontSize: 32, letterSpacing: -1.4, lineHeight: 34 },
  sub: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 21 },
  section: { fontFamily: fonts.medium, fontSize: 14, marginTop: 4, marginHorizontal: 6 },
  list: { gap: 8 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14, borderRadius: radius.tile },
  optionIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  optionTitle: { fontFamily: fonts.semibold, fontSize: 16 },
  optionSub: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 17 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioIn: { width: 8, height: 8, borderRadius: 4 },
  card: { borderRadius: radius.card, padding: 16, gap: 12 },
  fields: { paddingVertical: 4, gap: 0 },
  label: { fontFamily: fonts.medium, fontSize: 13 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { height: 38, paddingHorizontal: 14, borderRadius: radius.pill, justifyContent: 'center' },
  chipText: { fontFamily: fonts.medium, fontSize: 14 },
  hint: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  body: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 20 },
  small: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 19 },
  box: { width: 22, height: 22, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  two: { flexDirection: 'row', gap: 14 },
  field: { paddingVertical: 10, gap: 2 },
  fieldLabel: { fontFamily: fonts.medium, fontSize: 12 },
  input: { fontFamily: fonts.medium, fontSize: 16, padding: 0, minHeight: 24 },
  fieldError: { fontFamily: fonts.medium, fontSize: 12, marginTop: 2 },
  seg: { flexDirection: 'row', borderRadius: radius.pill, padding: 4, gap: 4 },
  segBtn: { flex: 1, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  segText: { fontFamily: fonts.medium, fontSize: 14 },
  sumRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 11 },
  todo: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  note: { flexDirection: 'row', gap: 8, marginHorizontal: 6 },
  noteText: { flex: 1, fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  cta: { height: 60, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  ctaText: { fontFamily: fonts.semibold, fontSize: 17 },
});
