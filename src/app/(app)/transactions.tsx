import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { Pressable } from '@/components/Pressable';
import { ProfileTap } from '@/components/ProfileTap';
import { Segmented } from '@/components/Segmented';
import { SheetModal } from '@/components/SheetModal';
import { ErrorText, LoadingView, Screen } from '@/components/ui';
import { WithholdingCard } from '@/components/WithholdingCard';
import { useAuth } from '@/lib/auth';
import { cleanTitle, formatEuro } from '@/lib/booking';
import { docTypeKey, isAvailable, isLate, listMyDocs, openDocFile, openDocSupport, type FiscalDoc } from '@/lib/fiscal-docs';
import { openStripeOnboarding, requestOnboardingUrl } from '@/lib/seller';
import { docsForTransaction, loadTransactions, transactionTarget, type Direction, type Transaction, type Transactions } from '@/lib/transactions';
import { fonts, useTheme } from '@/theme';

type Period = 'month' | 'year';
type Loaded = { key: string; data: Transactions | null; errorKey: string | null; docs: FiscalDoc[]; nowMs: number };

/** Tutti i miei pagamenti: in entrata e in uscita. Tocco su una riga → finestra con il dettaglio e il documento. */
export default function TransactionsScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { height } = useWindowDimensions();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [direction, setDirection] = useState<Direction>('in');
  const [period, setPeriod] = useState<Period>('month');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [selected, setSelected] = useState<Transaction | null>(null);
  const [opening, setOpening] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [ref] = useState(() => new Date());
  const key = `${direction}-${period}`;

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    const from = period === 'month' ? new Date(ref.getFullYear(), ref.getMonth(), 1) : new Date(ref.getFullYear(), 0, 1);
    const to = period === 'month' ? new Date(ref.getFullYear(), ref.getMonth() + 1, 1) : new Date(ref.getFullYear() + 1, 0, 1);
    (async () => {
      const [r, d] = await Promise.all([loadTransactions(userId, direction, from.toISOString(), to.toISOString()), listMyDocs()]);
      if (alive) setLoaded({ key: `${direction}-${period}`, data: r.data, errorKey: r.errorKey ?? d.errorKey, docs: d.docs, nowMs: Date.now() });
    })();
    return () => {
      alive = false;
    };
  }, [userId, direction, period, ref]);

  const stripe = useCallback(async () => {
    setOpening(true);
    setErrorKey(null);
    const { url, errorKey: failure } = await requestOnboardingUrl();
    if (url) openStripeOnboarding(url);
    else if (failure === 'fiscal.required') router.push('/fiscal-profile');
    else setErrorKey(failure);
    setOpening(false);
  }, []);

  if (!loaded) return <LoadingView />;

  const ready = loaded.key === key;
  const data = ready ? loaded.data : null;
  const incoming = direction === 'in';
  const monthName = ref.toLocaleDateString(i18n.language, { month: 'long' });
  const periodName = period === 'month' ? monthName : String(ref.getFullYear());
  const money = (c: number) => formatEuro(Math.abs(c), i18n.language);
  const signed = (tx: Transaction) => `${tx.amountCents === 0 ? '' : tx.direction === 'in' && tx.amountCents > 0 ? '+' : '−'}${money(tx.amountCents)}`;
  const euro0 = (c: number) => formatEuro(c, i18n.language).replace(/[,.]00(?=\D|$)/, '');
  const dayOf = (iso: string, long = false) => new Date(iso).toLocaleDateString(i18n.language, { day: 'numeric', month: long ? 'long' : 'short' });
  const what = (tx: Transaction) => {
    if (tx.kind === 'call') return t('earnings.call', { minutes: tx.minutes ?? 0 });
    if (tx.kind === 'package') return t('earnings.package');
    if (tx.kind === 'tip') return t('earnings.tip');
    return tx.title ? cleanTitle(tx.title) : t('earnings.session');
  };
  const state = (tx: Transaction) => {
    if (tx.refundedCents > 0) return t(tx.grossCents === 0 ? 'transactions.state.refunded' : 'transactions.state.partlyRefunded');
    return t(tx.direction === 'in' ? 'transactions.state.received' : 'transactions.state.paid');
  };

  const close = () => {
    setSelected(null);
    setErrorKey(null);
  };

  const view = async (d: FiscalDoc) => {
    if (!(await openDocFile(d))) setErrorKey('errors.generic');
  };

  const goTo = async (tx: Transaction) => {
    const target = await transactionTarget(tx);
    if (!target) return setErrorKey('errors.generic');
    close();
    router.push({ pathname: target.type === 'call' ? '/call/[id]' : '/session/[id]', params: { id: target.id } });
  };

  const line = (label: string, value: string, first = false) => (
    <View style={[styles.line, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.fill }]}>
      <Text style={[styles.lineLabel, { color: theme.muted }]}>{label}</Text>
      <Text style={[styles.lineValue, { color: theme.text }]}>{value}</Text>
    </View>
  );

  const docRow = (d: FiscalDoc, tx: Transaction) => {
    const type = t(`fiscalDocs.type.${docTypeKey(d)}`);
    if (isAvailable(d)) {
      return (
        <Pressable key={d.id} accessibilityRole="button" onPress={() => void view(d)} style={[styles.btn, { backgroundColor: theme.accent }]}>
          <Ionicons name="document-text-outline" size={20} color={theme.onAccent} />
          <Text style={[styles.btnText, { color: theme.onAccent }]}>{t('transactions.openDoc', { type })}</Text>
        </Pressable>
      );
    }
    const late = isLate(d, loaded.nowMs);
    if (tx.direction === 'in') {
      return (
        <Pressable key={d.id} accessibilityRole="button" onPress={() => { close(); router.push({ pathname: '/documents', params: { doc: d.id } }); }} style={[styles.btn, { backgroundColor: theme.accent }]}>
          <Ionicons name="cloud-upload-outline" size={20} color={theme.onAccent} />
          <Text style={[styles.btnText, { color: theme.onAccent }]}>{t('transactions.uploadDoc', { type })}</Text>
        </Pressable>
      );
    }
    return (
      <View key={d.id} style={[styles.pending, { backgroundColor: late ? theme.errorSoft : theme.bg }]}>
        <Ionicons name={late ? 'alert-circle-outline' : 'time-outline'} size={20} color={late ? theme.danger : theme.text} />
        <View style={styles.flex}>
          <Text style={[styles.name, { color: theme.text }]}>{t(late ? 'fiscalDocs.client.late' : 'fiscalDocs.client.pending', { type })}</Text>
          <Text style={[styles.sub, { color: late ? theme.danger : theme.muted }]}>{late ? t('fiscalDocs.client.lateSub', { date: dayOf(d.due_at, true) }) : t('fiscalDocs.client.pendingSub', { name: d.other_name, date: dayOf(d.due_at, true) })}</Text>
        </View>
        {late ? (
          <Pressable accessibilityRole="button" onPress={() => { close(); openDocSupport(d.id); }} style={[styles.small, { backgroundColor: theme.ink }]}>
            <Text style={styles.smallText}>{t('fiscalDocs.client.report')}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  const docs = selected ? docsForTransaction(selected, loaded.docs) : [];

  return (
    <Screen back>
      <Text style={[styles.title, { color: theme.text }]}>{t('transactions.title')}</Text>
      <Segmented
        value={direction}
        onChange={(v) => { setDirection(v); close(); }}
        options={[{ key: 'in', label: t('transactions.in') }, { key: 'out', label: t('transactions.out') }]}
      />

      <View style={[styles.hero, { backgroundColor: theme.ink }]}>
        <View style={styles.heroTop}>
          <Text style={[styles.heroLabel, { color: theme.inkMuted }]}>{t(incoming ? 'transactions.netIn' : 'transactions.spentIn', { period: periodName })}</Text>
          <View style={[styles.toggle, { backgroundColor: theme.inkSurface2 }]}>
            {(['month', 'year'] as Period[]).map((p) => (
              <Pressable key={p} accessibilityRole="button" accessibilityState={{ selected: period === p }} onPress={() => setPeriod(p)} style={[styles.toggleItem, period === p && { backgroundColor: '#FFFFFF' }]}>
                <Text style={[styles.toggleText, { color: period === p ? theme.ink : '#FFFFFF' }]}>{p === 'month' ? monthName.charAt(0).toUpperCase() + monthName.slice(1) : t('earnings.year')}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <Text style={[styles.heroBig, { color: theme.accent }]}>{data ? euro0(data.totalCents) : '…'}</Text>
        <Text style={[styles.heroSub, { color: theme.inkMuted }]}>
          {data ? [t('transactions.count', { count: data.count }), incoming ? t('transactions.fees', { amount: euro0(data.feeCents) }) : null].filter(Boolean).join(' · ') : ' '}
        </Text>
      </View>

      {ready && loaded.errorKey ? <ErrorText>{t(loaded.errorKey)}</ErrorText> : null}
      <View style={[styles.list, { backgroundColor: theme.surface }]}>
        {data && data.items.length > 0 ? (
          data.items.map((tx, i) => (
            <Pressable key={tx.id} accessibilityRole="button" onPress={() => { setSelected(tx); setErrorKey(null); }} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.fill }]}>
              <ProfileTap userId={tx.otherId}><Avatar name={tx.otherName} seed={tx.otherId} size={40} round={20} path={tx.otherAvatar} /></ProfileTap>
              <View style={styles.flex}>
                <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>{tx.otherName}</Text>
                <Text style={[styles.sub, { color: theme.muted }]} numberOfLines={1}>
                  {what(tx)} · {dayOf(tx.at)}{tx.refundedCents > 0 ? ` · ${state(tx)}` : ''}
                </Text>
              </View>
              <Text style={[styles.amount, { color: theme.text }]}>{signed(tx)}</Text>
              <Ionicons name="chevron-forward" size={18} color={theme.muted} />
            </Pressable>
          ))
        ) : (
          <Text style={[styles.empty, { color: theme.muted }]}>{ready ? t(incoming ? 'transactions.emptyIn' : 'transactions.emptyOut') : t('common.loading')}</Text>
        )}
      </View>

      {incoming ? (
        <>
          {!selected && errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
          <View style={styles.buttons}>
            <Pressable accessibilityRole="button" onPress={() => router.push('/fiscal-profile')} style={[styles.half, { backgroundColor: theme.surface }]}>
              <Text style={[styles.btnText, { color: theme.text }]}>{t('earnings.tax')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={opening} onPress={() => void stripe()} style={[styles.half, { backgroundColor: theme.ink }]}>
              <Text style={[styles.btnText, { color: '#FFFFFF' }]}>{t('earnings.stripeProfile')}</Text>
            </Pressable>
          </View>
        </>
      ) : null}

      <SheetModal visible={!!selected} onRequestClose={close}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={close} style={styles.backdrop} />
        {selected ? (
          <View style={[styles.sheet, { backgroundColor: theme.surface, maxHeight: height * 0.85 }]}>
            <View style={[styles.grabber, { backgroundColor: theme.fill }]} />
            <ScrollView contentContainerStyle={styles.sheetBody}>
              <View>
                <Text style={[styles.sheetAmount, { color: theme.text }]}>{signed(selected)}</Text>
                <Text style={[styles.sheetSub, { color: theme.muted }]}>{selected.otherName} · {what(selected)}</Text>
              </View>
              <View>
                {line(t('transactions.date'), dayOf(selected.at, true), true)}
                {selected.direction === 'in' ? line(t('transactions.paidByClient'), money(selected.grossCents)) : null}
                {selected.direction === 'in' ? line(t('transactions.fee'), money(selected.feeCents)) : null}
                {selected.refundedCents > 0 ? line(t('transactions.refunded'), money(selected.refundedCents)) : null}
                {selected.withholdingCents > 0 ? line(t('transactions.withholding'), money(selected.withholdingCents)) : null}
                {line(t('transactions.stateLabel'), state(selected))}
              </View>
              <WithholdingCard key={selected.id} bookingId={selected.bookingId ?? undefined} callId={selected.callId ?? undefined} packageId={selected.packageId} />
              {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
              {docs.length > 0 ? docs.map((d) => docRow(d, selected)) : <Text style={[styles.empty, { color: theme.muted }]}>{t('transactions.noDoc')}</Text>}
              <Pressable accessibilityRole="button" onPress={() => void goTo(selected)} style={[styles.btn, { backgroundColor: theme.bg }]}>
                <Text style={[styles.btnText, { color: theme.text }]}>{t(selected.callId || selected.tipCallId ? 'transactions.goCall' : 'transactions.goBooking')}</Text>
              </Pressable>
            </ScrollView>
          </View>
        ) : null}
      </SheetModal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  title: { fontFamily: fonts.semibold, fontSize: 36, letterSpacing: -1.4, lineHeight: 37, marginBottom: 14 },
  hero: { borderRadius: 30, padding: 18, gap: 6, marginBottom: 12 },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  heroLabel: { fontFamily: fonts.regular, fontSize: 14, flexShrink: 1 },
  toggle: { flexDirection: 'row', padding: 3, borderRadius: 999 },
  toggleItem: { height: 28, paddingHorizontal: 10, borderRadius: 999, justifyContent: 'center' },
  toggleText: { fontFamily: fonts.semibold, fontSize: 12 },
  heroBig: { fontFamily: fonts.semibold, fontSize: 48, letterSpacing: -2.4, lineHeight: 52 },
  heroSub: { fontFamily: fonts.regular, fontSize: 13 },
  list: { borderRadius: 30, padding: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10 },
  name: { fontFamily: fonts.semibold, fontSize: 15 },
  sub: { fontFamily: fonts.regular, fontSize: 12 },
  amount: { fontFamily: fonts.semibold, fontSize: 16 },
  empty: { fontFamily: fonts.regular, fontSize: 14, padding: 16, textAlign: 'center' },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 12 },
  half: { flex: 1, height: 56, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1 },
  sheet: { borderTopLeftRadius: 40, borderTopRightRadius: 40, paddingTop: 12, maxWidth: 480, width: '100%', alignSelf: 'center' },
  grabber: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center' },
  sheetBody: { padding: 18, paddingBottom: 32, gap: 12 },
  sheetAmount: { fontFamily: fonts.semibold, fontSize: 36, letterSpacing: -1.4 },
  sheetSub: { fontFamily: fonts.medium, fontSize: 14 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 10 },
  lineLabel: { fontFamily: fonts.regular, fontSize: 14, flexShrink: 1 },
  lineValue: { fontFamily: fonts.semibold, fontSize: 14 },
  pending: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 18 },
  small: { height: 36, paddingHorizontal: 14, borderRadius: 999, justifyContent: 'center' },
  smallText: { color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 14 },
  btn: { height: 56, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnText: { fontFamily: fonts.semibold, fontSize: 15 },
});
