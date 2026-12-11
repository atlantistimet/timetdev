import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from '@/components/Pressable';
import { SheetModal } from '@/components/SheetModal';
import { ErrorText, TextField } from '@/components/ui';
import { loadBilling, loadCheckoutInfo, lookupVat, saveBilling, setBillingDefault, type BillingProfiles, type BuyerKind, type CheckoutInfo, type ClientRegime } from '@/lib/business';
import { splitAddress } from '@/lib/address';
import { useAuth } from '@/lib/auth';
import { fonts, useTheme } from '@/theme';

export type BusinessState = {
  profiles: BillingProfiles;
  info: CheckoutInfo;
  /** La scelta dell'interruttore «Acquisti come». */
  mode: BuyerKind;
  /** Compro come società: dati salvati e acquisto permesso verso questo venditore. */
  asBusiness: boolean;
  /** «Società» scelto ma senza dati (o non permesso): non si può ancora pagare. */
  incomplete: boolean;
  /** Scatta la ritenuta: si paga il netto. */
  withholding: boolean;
  setMode: (mode: BuyerKind) => void;
  /** Il privato non vuole più chiedere il documento. */
  dropDocument: () => Promise<void>;
  reload: () => Promise<void>;
};

const NO_INFO: CheckoutInfo = { withholding: false, business_blocked: false, vat_rate: 0, invoice_available: true };

export function useBusiness(sellerId: string | null | undefined): BusinessState {
  const [data, setData] = useState<{ profiles: BillingProfiles; info: CheckoutInfo }>({ profiles: { privato: null, societa: null }, info: NO_INFO });
  const [choice, setChoice] = useState<BuyerKind | null>(null);

  useEffect(() => {
    if (!sellerId) return;
    let alive = true;
    (async () => {
      const [profiles, info] = await Promise.all([loadBilling(), loadCheckoutInfo(sellerId)]);
      if (alive) setData({ profiles, info });
    })();
    return () => {
      alive = false;
    };
  }, [sellerId]);

  const reload = async () => {
    const profiles = await loadBilling();
    setData((d) => ({ ...d, profiles }));
  };
  const mode = choice ?? (data.profiles.societa?.use_by_default ? 'societa' : 'privato');
  const regime = data.profiles.societa?.tax_regime;
  // il forfettario non trattiene nulla: il blocco per ritenuta non lo riguarda
  const asBusiness = mode === 'societa' && !!regime && !(data.info.business_blocked && regime !== 'forfettario');
  return {
    ...data,
    mode,
    asBusiness,
    incomplete: mode === 'societa' && !asBusiness,
    withholding: asBusiness && regime === 'ordinario' && data.info.withholding,
    setMode: (next) => {
      setChoice(next);
      if (data.profiles.societa) void setBillingDefault('societa', next === 'societa');
    },
    dropDocument: async () => {
      await setBillingDefault('privato', false);
      await reload();
    },
    reload,
  };
}

/** «Acquisti come» Privato / Società, e sotto il pulsante che apre il foglio con i dati per il documento. */
export function BusinessRow({ business, note }: { business: BusinessState; note?: string | null }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const { mode, profiles, info } = business;
  const company = mode === 'societa';
  const blocked = company && info.business_blocked && profiles.societa?.tax_regime !== 'forfettario';
  const saved = company ? profiles.societa : profiles.privato?.use_by_default ? profiles.privato : null;

  const title = saved ? saved.billing_name : t(company ? 'business.addData' : 'business.wantInvoice');
  const sub = blocked
    ? t('business.blocked')
    : saved
      ? company
        ? saved.tax_regime
          ? t('business.savedCompany', { vat: saved.vat_number })
          : t('business.errors.regime_required')
        : t(saved.doc_request === 'ricevuta' ? 'business.savedReceipt' : 'business.savedInvoice')
      : null;

  return (
    <View style={styles.wrap}>
      <Text style={[styles.heading, { color: theme.text }]}>{t('business.buyAs')}</Text>
      <View style={[styles.toggle, { backgroundColor: theme.surface }]}>
        {(['privato', 'societa'] as const).map((k) => (
          <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: mode === k }} onPress={() => business.setMode(k)} style={[styles.option, mode === k && { backgroundColor: theme.ink }]}>
            <Text style={[styles.optionText, { color: mode === k ? theme.inkOn : theme.text }]}>{t(`business.kind.${k}`)}</Text>
          </Pressable>
        ))}
      </View>
      <Pressable accessibilityRole="button" disabled={blocked} onPress={() => setOpen(true)} style={[styles.row, { backgroundColor: theme.surface }]}>
        <Ionicons name={company ? 'business-outline' : 'document-text-outline'} size={22} color={theme.text} />
        <View style={styles.flex}>
          <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>{title}</Text>
          {sub ? <Text style={[styles.sub, { color: theme.muted }]}>{sub}</Text> : null}
        </View>
        {blocked ? null : saved ? <Text style={[styles.change, { color: theme.text }]}>{t('business.change')}</Text> : <Ionicons name="chevron-forward" size={18} color={theme.muted} />}
      </Pressable>
      {note ? (
        <View style={[styles.note, { backgroundColor: theme.accent }]}>
          <Ionicons name="information-circle-outline" size={18} color={theme.onAccent} />
          <Text style={[styles.noteText, { color: theme.onAccent }]}>{note}</Text>
        </View>
      ) : null}
      <SheetModal visible={open} onRequestClose={() => setOpen(false)}>
        <BillingSheet key={mode} business={business} onClose={() => setOpen(false)} />
      </SheetModal>
    </View>
  );
}

function BillingSheet({ business, onClose }: { business: BusinessState; onClose: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const company = business.mode === 'societa';
  const accountEmail = useAuth().session?.user.email ?? '';
  const saved = business.profiles[business.mode];
  const canInvoice = business.info.invoice_available;
  const [docRequest, setDocRequest] = useState<'fattura' | 'ricevuta'>(canInvoice ? (saved?.doc_request ?? 'fattura') : 'ricevuta');
  const [form, setForm] = useState({
    name: saved?.billing_name ?? '', street: saved?.street ?? '', postal_code: saved?.postal_code ?? '', city: saved?.city ?? '', province: saved?.province ?? '',
    vat: saved?.vat_number ?? '', tax_code: saved?.tax_code ?? '', dest: saved?.sdi_code ?? saved?.pec ?? '', email: saved?.email ?? accountEmail,
  });
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  // L'indirizzo intero può arrivare in uno qualsiasi dei campi: se si riconosce, lo si divide.
  const setAddress = (key: 'street' | 'postal_code' | 'city') => (value: string) =>
    setForm((f) => {
      const a = splitAddress(value, f[key]);
      if (a) return { ...f, street: a.street, postal_code: a.postalCode, city: a.city, province: a.province || f.province };
      return { ...f, [key]: key === 'postal_code' ? value.replace(/\D/g, '').slice(0, 5) : value };
    });
  const [regime, setRegime] = useState<ClientRegime | null>(saved?.tax_regime ?? null);
  const [found, setFound] = useState<{ vat: string; name: string | null; errorKey: string | null } | null>(saved?.vat_number ? { vat: saved.vat_number, name: saved.billing_name, errorKey: null } : null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const digits = form.vat.replace(/\D/g, '');
  const checked = company && found?.vat === digits ? found : null;
  const checking = company && digits.length === 11 && !checked;

  useEffect(() => {
    if (!company || digits.length !== 11 || found?.vat === digits) return;
    let alive = true;
    (async () => {
      const r = await lookupVat(digits);
      if (!alive) return;
      setFound({ vat: digits, name: r.data?.name ?? null, errorKey: r.errorKey });
      if (r.data?.name) setForm((f) => ({ ...f, name: r.data!.name! }));
    })();
    return () => {
      alive = false;
    };
  }, [company, digits, found]);

  const verified = !!checked && !checked.errorKey;
  // Registro che non risponde: si può premere comunque, il server riprova la verifica al salvataggio.
  const rejected = checked?.errorKey === 'business.errors.vat_invalid' || checked?.errorKey === 'business.errors.vat_not_found';
  const filled = [form.name, form.street, form.postal_code, form.city, form.province, form.tax_code, form.email].every((v) => v.trim().length > 0);
  const ready = filled && !busy && (!company || (!!checked && !rejected && !!regime && form.dest.trim().length > 0));

  const save = async () => {
    setBusy(true);
    setErrorKey(null);
    const dest = form.dest.trim();
    const r = await saveBilling({
      kind: business.mode, name: form.name, email: form.email, tax_code: form.tax_code, street: form.street, postal_code: form.postal_code, city: form.city, province: form.province,
      ...(dest.includes('@') ? { pec: dest } : { sdi_code: dest }),
      ...(company ? { vat_number: digits, tax_regime: regime ?? undefined } : { doc_request: docRequest }),
    });
    if (r.errorKey) {
      setBusy(false);
      return setErrorKey(r.errorKey);
    }
    await business.reload();
    if (company) business.setMode('societa');
    setBusy(false);
    onClose();
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} style={[styles.flex, { minHeight: insets.top + 12 }]} />
      <View style={[styles.sheet, { backgroundColor: theme.surface, maxHeight: height * 0.85 }]}>
        <View style={[styles.grabber, { backgroundColor: theme.fill }]} />
        <View style={styles.head}>
          <Text style={[styles.sheetTitle, { color: theme.text }]}>{t(company ? 'business.sheetCompany' : 'business.sheetPrivate')}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} style={[styles.x, { backgroundColor: theme.bg }]}>
            <Ionicons name="close" size={20} color={theme.ink} />
          </Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.form}>
          {company ? null : (
            <>
              <View style={[styles.toggle, { backgroundColor: theme.bg }]}>
                {(['fattura', 'ricevuta'] as const).map((d) => {
                  const off = d === 'fattura' && !canInvoice;
                  return (
                    <Pressable key={d} accessibilityRole="button" accessibilityState={{ selected: docRequest === d, disabled: off }} disabled={off} onPress={() => setDocRequest(d)} style={[styles.option, docRequest === d && { backgroundColor: theme.ink }, off && styles.off]}>
                      <Text style={[styles.optionText, { color: docRequest === d ? theme.inkOn : theme.text }]}>{t(`business.doc.${d}`)}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {canInvoice ? null : <Text style={[styles.sub, { color: theme.muted }]}>{t('business.noInvoice')}</Text>}
            </>
          )}
          <TextField label={t(company ? 'business.name' : 'business.fullName')} value={form.name} onChangeText={set('name')} autoComplete={company ? 'organization' : 'name'} textContentType={company ? 'organizationName' : 'name'} editable={!(verified && checked.name)} hint={verified && checked.name ? t('business.nameFromRegistry') : undefined} />
          <TextField label={t('business.street')} value={form.street} onChangeText={setAddress('street')} autoComplete="address-line1" textContentType="streetAddressLine1" />
          <View style={styles.pair}>
            <View style={styles.small}><TextField label={t('business.postalCode')} value={form.postal_code} onChangeText={setAddress('postal_code')} keyboardType="number-pad" autoComplete="postal-code" textContentType="postalCode" /></View>
            <View style={styles.flex}><TextField label={t('business.city')} value={form.city} onChangeText={setAddress('city')} autoComplete="postal-address-locality" textContentType="addressCity" /></View>
            <View style={styles.tiny}><TextField label={t('business.province')} value={form.province} onChangeText={set('province')} autoCapitalize="characters" maxLength={2} autoComplete="postal-address-region" textContentType="addressState" /></View>
          </View>
          {company ? (
            <>
              <TextField label={t('business.vat')} value={form.vat} onChangeText={set('vat')} keyboardType="number-pad" maxLength={13} error={checked?.errorKey ? t(checked.errorKey) : null} hint={verified ? t('business.verified') : undefined} />
              {checking ? <ActivityIndicator color={theme.text} /> : null}
              <Text style={[styles.label, { color: theme.text }]}>{t('business.regime')}</Text>
              <View style={[styles.toggle, { backgroundColor: theme.bg }]}>
                {(['ordinario', 'forfettario'] as const).map((r) => (
                  <Pressable key={r} accessibilityRole="button" accessibilityState={{ selected: regime === r }} onPress={() => setRegime(r)} style={[styles.option, regime === r && { backgroundColor: theme.ink }]}>
                    <Text style={[styles.optionText, { color: regime === r ? theme.inkOn : theme.text }]}>{t(`business.regimes.${r}`)}</Text>
                  </Pressable>
                ))}
              </View>
              {regime === 'forfettario' ? (
                <View style={[styles.note, { backgroundColor: theme.accent }]}>
                  <Ionicons name="information-circle-outline" size={18} color={theme.onAccent} />
                  <Text style={[styles.noteText, { color: theme.onAccent }]}>{t('business.noWithholding')}</Text>
                </View>
              ) : null}
            </>
          ) : null}
          <TextField label={t('business.taxCode')} value={form.tax_code} onChangeText={set('tax_code')} autoCapitalize="characters" autoCorrect={false} maxLength={16} />
          {company || docRequest === 'fattura' ? (
            <TextField label={t(company ? 'business.dest' : 'business.destPrivate')} value={form.dest} onChangeText={set('dest')} autoCapitalize="none" autoCorrect={false} hint={t('business.destHint')} />
          ) : null}
          <TextField label={t('business.email')} value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress" />
          <Text style={[styles.sub, { color: theme.muted }]}>{t('business.savedHint')}</Text>
          {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
          <Pressable accessibilityRole="button" disabled={!ready} onPress={() => void save()} style={[styles.btn, { backgroundColor: theme.ink, opacity: ready ? 1 : 0.4 }]}>
            {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={[styles.btnText, { color: '#FFFFFF' }]}>{t('business.use')}</Text>}
          </Pressable>
          {!company && saved?.use_by_default ? (
            <Pressable accessibilityRole="button" onPress={() => { void business.dropDocument(); onClose(); }} style={[styles.btn, { backgroundColor: theme.bg }]}>
              <Text style={[styles.btnText, { color: theme.text }]}>{t('business.noDocument')}</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  wrap: { gap: 8 },
  heading: { fontFamily: fonts.semibold, fontSize: 22, letterSpacing: -0.45, marginTop: 4 },
  toggle: { flexDirection: 'row', borderRadius: 999, padding: 4, gap: 4 },
  option: { flex: 1, height: 42, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  optionText: { fontFamily: fonts.semibold, fontSize: 14 },
  off: { opacity: 0.35 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 22, padding: 14 },
  title: { fontFamily: fonts.semibold, fontSize: 15 },
  sub: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  change: { fontFamily: fonts.semibold, fontSize: 13 },
  note: { flexDirection: 'row', gap: 8, borderRadius: 18, padding: 12 },
  noteText: { flex: 1, fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  sheet: { borderTopLeftRadius: 40, borderTopRightRadius: 40, paddingTop: 14, flexShrink: 1, maxWidth: 480, width: '100%', alignSelf: 'center' },
  form: { padding: 18, paddingTop: 12, paddingBottom: 32, gap: 12 },
  grabber: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingTop: 10 },
  x: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: fonts.semibold, fontSize: 14, marginBottom: -4 },
  sheetTitle: { flex: 1, fontFamily: fonts.semibold, fontSize: 22, letterSpacing: -0.6 },
  pair: { flexDirection: 'row', gap: 8 },
  small: { width: 92 },
  tiny: { width: 66 },
  btn: { height: 56, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: fonts.semibold, fontSize: 15 },
});
