import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { SheetModal } from '@/components/SheetModal';
import { ErrorText, TextField } from '@/components/ui';
import { loadBilling, loadCheckoutInfo, lookupVat, saveBilling, setBusinessDefault, type Billing, type CheckoutInfo } from '@/lib/business';
import { fonts, useTheme } from '@/theme';

export type BusinessState = {
  billing: Billing | null;
  info: CheckoutInfo;
  /** Compro per la mia attività (dati salvati e acquisto permesso verso questo venditore). */
  asBusiness: boolean;
  /** Scatta la ritenuta: si paga il netto. */
  withholding: boolean;
  /** La scelta fatta in questa schermata. */
  choose: (use: boolean) => void;
  reload: () => Promise<void>;
};

export function useBusiness(sellerId: string | null | undefined): BusinessState {
  const [data, setData] = useState<{ billing: Billing | null; info: CheckoutInfo }>({ billing: null, info: { withholding: false, business_blocked: false, vat_rate: 0 } });
  const [choice, setChoice] = useState<boolean | null>(null);

  useEffect(() => {
    if (!sellerId) return;
    let alive = true;
    (async () => {
      const [billing, info] = await Promise.all([loadBilling(), loadCheckoutInfo(sellerId)]);
      if (alive) setData({ billing, info });
    })();
    return () => {
      alive = false;
    };
  }, [sellerId]);

  const asBusiness = !!data.billing && (choice ?? data.billing.use_by_default) && !data.info.business_blocked;
  return {
    ...data,
    asBusiness,
    withholding: asBusiness && data.info.withholding,
    choose: (use) => {
      setChoice(use);
      if (data.billing) void setBusinessDefault(use);
    },
    reload: async () => {
      const billing = await loadBilling();
      setData((d) => ({ ...d, billing }));
    },
  };
}

/** Riga «Acquisti per la tua attività?» e foglio dal basso con i dati: la partita IVA si verifica prima di usarla. */
export function BusinessRow({ business, note }: { business: BusinessState; note?: string | null }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const { billing, asBusiness, info } = business;
  const blocked = info.business_blocked;

  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        disabled={blocked}
        onPress={() => setOpen(true)}
        style={[styles.row, { backgroundColor: asBusiness ? theme.ink : theme.surface }]}>
        <Ionicons name="business-outline" size={22} color={asBusiness ? theme.accent : theme.text} />
        <View style={styles.flex}>
          <Text style={[styles.title, { color: asBusiness ? theme.inkOn : theme.text }]} numberOfLines={1}>
            {asBusiness ? billing!.billing_name : t('business.row')}
          </Text>
          <Text style={[styles.sub, { color: asBusiness ? theme.inkMuted : theme.muted }]}>
            {blocked ? t('business.blocked') : asBusiness ? t('business.rowOn', { vat: billing!.vat_number }) : t('business.rowSub')}
          </Text>
        </View>
        {blocked ? null : asBusiness ? <Text style={[styles.change, { color: theme.accent }]}>{t('business.change')}</Text> : <Ionicons name="chevron-forward" size={18} color={theme.muted} />}
      </Pressable>
      {note ? (
        <View style={[styles.note, { backgroundColor: theme.accent }]}>
          <Ionicons name="information-circle-outline" size={18} color={theme.onAccent} />
          <Text style={[styles.noteText, { color: theme.onAccent }]}>{note}</Text>
        </View>
      ) : null}
      <SheetModal visible={open} onRequestClose={() => setOpen(false)}>
        <BusinessSheet business={business} onClose={() => setOpen(false)} />
      </SheetModal>
    </View>
  );
}

function BusinessSheet({ business, onClose }: { business: BusinessState; onClose: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const saved = business.billing;
  const [vat, setVat] = useState(saved?.vat_number ?? '');
  const [dest, setDest] = useState(saved?.sdi_code ?? saved?.pec ?? '');
  const [name, setName] = useState(saved?.billing_name ?? '');
  const [found, setFound] = useState<{ vat: string; name: string | null; errorKey: string | null } | null>(saved ? { vat: saved.vat_number, name: saved.billing_name, errorKey: null } : null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const digits = vat.replace(/\D/g, '');
  const checked = found?.vat === digits ? found : null;
  const checking = digits.length === 11 && !checked;

  useEffect(() => {
    if (digits.length !== 11 || found?.vat === digits) return;
    let alive = true;
    (async () => {
      const r = await lookupVat(digits);
      if (!alive) return;
      setFound({ vat: digits, name: r.data?.name ?? null, errorKey: r.errorKey });
      if (r.data) setName(r.data.name ?? '');
    })();
    return () => {
      alive = false;
    };
  }, [digits, found]);

  const verified = !!checked && !checked.errorKey;
  const ready = verified && dest.trim().length > 0 && name.trim().length > 0 && !busy;

  const save = async () => {
    setBusy(true);
    setErrorKey(null);
    const value = dest.trim();
    const r = await saveBilling({ vat: digits, name: name.trim(), ...(value.includes('@') ? { pec: value } : { sdi: value }) });
    if (r.errorKey) {
      setBusy(false);
      return setErrorKey(r.errorKey);
    }
    await business.reload();
    business.choose(true);
    setBusy(false);
    onClose();
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} style={styles.flex} />
      <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
        <View style={[styles.grabber, { backgroundColor: theme.fill }]} />
        <Text style={[styles.sheetTitle, { color: theme.text }]}>{t('business.sheetTitle')}</Text>
        <TextField label={t('business.vat')} value={vat} onChangeText={setVat} keyboardType="number-pad" maxLength={13} error={checked?.errorKey ? t(checked.errorKey) : null} hint={verified ? t('business.verified') : undefined} />
        {checking ? <ActivityIndicator color={theme.text} /> : null}
        {verified ? (
          <TextField label={t(checked.name ? 'business.nameFromRegistry' : 'business.name')} value={name} onChangeText={setName} editable={!checked.name} />
        ) : null}
        <TextField label={t('business.dest')} value={dest} onChangeText={setDest} autoCapitalize="none" autoCorrect={false} hint={t('business.destHint')} />
        <Text style={[styles.sub, { color: theme.muted }]}>{t('business.savedHint')}</Text>
        {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
        <Pressable accessibilityRole="button" disabled={!ready} onPress={() => void save()} style={[styles.btn, { backgroundColor: theme.ink, opacity: ready ? 1 : 0.4 }]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={[styles.btnText, { color: '#FFFFFF' }]}>{t('business.use')}</Text>}
        </Pressable>
        {business.asBusiness ? (
          <Pressable accessibilityRole="button" onPress={() => { business.choose(false); onClose(); }} style={[styles.btn, { backgroundColor: theme.bg }]}>
            <Text style={[styles.btnText, { color: theme.text }]}>{t('business.private')}</Text>
          </Pressable>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  wrap: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 22, padding: 14 },
  title: { fontFamily: fonts.semibold, fontSize: 15 },
  sub: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  change: { fontFamily: fonts.semibold, fontSize: 13 },
  note: { flexDirection: 'row', gap: 8, borderRadius: 18, padding: 12 },
  noteText: { flex: 1, fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  sheet: { borderTopLeftRadius: 40, borderTopRightRadius: 40, padding: 18, paddingBottom: 32, gap: 12, maxWidth: 480, width: '100%', alignSelf: 'center' },
  grabber: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center' },
  sheetTitle: { fontFamily: fonts.semibold, fontSize: 22, letterSpacing: -0.6 },
  btn: { height: 56, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: fonts.semibold, fontSize: 15 },
});
