import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { Segmented } from '@/components/Segmented';
import { SheetModal } from '@/components/SheetModal';
import { WithholdingCard } from '@/components/WithholdingCard';
import { ErrorText, LoadingView, Screen } from '@/components/ui';
import { cleanTitle, formatEuro } from '@/lib/booking';
import { docTypeKey, isLate, isOpen, listMyDocs, openDocFile, openDocSupport, pickFile, pickPhoto, uploadDoc, type FiscalDoc } from '@/lib/fiscal-docs';
import { fonts, useTheme } from '@/theme';

type Loaded = { docs: FiscalDoc[]; errorKey: string | null; nowMs: number };

/**
 * Documenti fiscali. «Emessi» (da venditore): da completare e completati, il foglio serve a caricare il file.
 * «Ricevuti» (da cliente): in arrivo e disponibili, il foglio serve ad aprirlo o a segnalare un ritardo.
 */
export default function DocumentsScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const params = useLocalSearchParams<{ doc?: string }>();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [tab, setTab] = useState<'issued' | 'received'>('issued');
  const [openId, setOpenId] = useState<string | null>(params.doc ?? null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [doneKey, setDoneKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await listMyDocs();
    setLoaded({ ...r, nowMs: Date.now() });
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const r = await listMyDocs();
      if (alive) setLoaded({ ...r, nowMs: Date.now() });
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (!loaded) return <LoadingView />;

  const { docs, nowMs } = loaded;
  const day = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: 'numeric', month: 'long' });
  const euro = (c: number) => formatEuro(c, i18n.language).replace(/[,.]00(?=\D|$)/, '');
  const typeOf = (d: FiscalDoc) => t(`fiscalDocs.type.${docTypeKey(d)}`);
  const titleOf = (d: FiscalDoc) => (d.kind === 'nota_credito' ? typeOf(d) : d.title ? cleanTitle(d.title) : t(`fiscalDocs.subject.${d.subject_type}`));

  const issued = tab === 'issued';
  const mine = docs.filter((d) => d.role === (issued ? 'seller' : 'client'));
  const open = mine.filter(isOpen).sort((a, b) => a.due_at.localeCompare(b.due_at));
  const done = mine.filter((d) => !isOpen(d)).sort((a, b) => (b.released_at ?? b.created_at).localeCompare(a.released_at ?? a.created_at));
  const current = docs.find((d) => d.id === openId) ?? null;

  const close = () => {
    setOpenId(null);
    setErrorKey(null);
  };

  const upload = async (from: 'file' | 'photo') => {
    if (!current) return;
    setErrorKey(null);
    const picked = from === 'file' ? await pickFile() : await pickPhoto();
    if (!picked) return;
    setBusy(true);
    const failure = await uploadDoc(current.id, picked);
    setBusy(false);
    if (failure) return setErrorKey(failure);
    setOpenId(null);
    setDoneKey('fiscalDocs.done');
    await load();
  };

  const view = async () => {
    if (current && !(await openDocFile(current))) setErrorKey('errors.generic');
  };

  const goTo = (d: FiscalDoc) => {
    close();
    if (d.booking_id) router.push({ pathname: '/session/[id]', params: { id: d.booking_id } });
    else if (d.call_id) router.push({ pathname: '/call/[id]', params: { id: d.call_id } });
    else router.push('/bookings');
  };

  const row = (d: FiscalDoc, i: number) => {
    const late = isOpen(d) && isLate(d, nowMs);
    const sub = isOpen(d)
      ? t(late ? 'fiscalDocs.late' : 'fiscalDocs.due', { date: day(d.due_at) })
      : d.status === 'annullato'
        ? t('fiscalDocs.cancelled')
        : t(issued ? 'fiscalDocs.uploadedOn' : 'fiscalDocs.receivedOn', { date: day(d.released_at ?? d.created_at) });
    const tint = late ? theme.danger : isOpen(d) ? theme.ink : d.status === 'annullato' ? theme.muted : theme.success;
    const bg = late ? theme.errorSoft : isOpen(d) ? theme.accent : d.status === 'annullato' ? theme.fill : theme.successSoft;
    return (
      <Pressable key={d.id} accessibilityRole="button" onPress={() => { setOpenId(d.id); setDoneKey(null); }} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.fill }]}>
        <View style={[styles.icon, { backgroundColor: bg }]}>
          <Ionicons name={isOpen(d) ? (late ? 'alert-circle-outline' : 'document-text-outline') : d.status === 'annullato' ? 'close' : 'checkmark'} size={20} color={tint} />
        </View>
        <View style={styles.flex}>
          <Text style={[styles.rowName, { color: theme.text }]} numberOfLines={1}>
            {titleOf(d)} · {d.other_name}
          </Text>
          <Text style={[styles.rowSub, { color: late ? theme.danger : theme.muted }]} numberOfLines={1}>
            {sub} · {euro(d.total_cents)}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={theme.muted} />
      </Pressable>
    );
  };

  const sheetSub = (d: FiscalDoc) =>
    isOpen(d) ? t(isLate(d, nowMs) ? 'fiscalDocs.sheetLate' : 'fiscalDocs.sheetDue', { date: day(d.due_at) }) : d.status === 'annullato' ? t('fiscalDocs.cancelled') : t(issued ? 'fiscalDocs.sheetDone' : 'fiscalDocs.receivedOn', { date: day(d.released_at ?? d.created_at) });

  return (
    <Screen back>
      <Text style={[styles.title, { color: theme.text }]}>{t('fiscalDocs.title')}</Text>
      <Segmented
        value={tab}
        onChange={(v) => { setTab(v); setDoneKey(null); }}
        options={[{ key: 'issued', label: t('fiscalDocs.issued') }, { key: 'received', label: t('fiscalDocs.received') }]}
      />
      <Text style={[styles.intro, { color: theme.muted }]}>{t(issued ? 'fiscalDocs.intro' : 'fiscalDocs.receivedIntro')}</Text>
      {loaded.errorKey ? <ErrorText>{t(loaded.errorKey)}</ErrorText> : null}
      {doneKey ? (
        <View style={[styles.note, { backgroundColor: theme.accent }]}>
          <Text style={[styles.noteText, { color: theme.onAccent }]}>{t(doneKey)}</Text>
        </View>
      ) : null}

      <Text style={[styles.section, { color: theme.text }]}>
        {t(issued ? 'fiscalDocs.toComplete' : 'fiscalDocs.incoming')} {open.length > 0 ? `· ${open.length}` : ''}
      </Text>
      <View style={[styles.list, { backgroundColor: theme.surface }]}>
        {open.length > 0 ? open.map(row) : <Text style={[styles.empty, { color: theme.muted }]}>{t(issued ? 'fiscalDocs.emptyOpen' : 'fiscalDocs.emptyIncoming')}</Text>}
      </View>

      <Text style={[styles.section, { color: theme.text }]}>{t(issued ? 'fiscalDocs.completed' : 'fiscalDocs.available')}</Text>
      <View style={[styles.list, { backgroundColor: theme.surface }]}>
        {done.length > 0 ? done.map(row) : <Text style={[styles.empty, { color: theme.muted }]}>{t(issued ? 'fiscalDocs.emptyDone' : 'fiscalDocs.emptyAvailable')}</Text>}
      </View>

      <SheetModal visible={!!current} onRequestClose={close}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={close} style={styles.flex} />
        {current ? (
          <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
            <View style={[styles.grabber, { backgroundColor: theme.fill }]} />
            <View style={styles.sheetHead}>
              <Text style={[styles.sheetTitle, { color: theme.text }]} numberOfLines={2}>
                {titleOf(current)} · {euro(current.total_cents)}
              </Text>
              <Text style={[styles.sheetSub, { color: theme.text }]}>{t(issued ? 'fiscalDocs.sheetFor' : 'fiscalDocs.sheetFrom', { type: typeOf(current), name: current.other_name })}</Text>
              <Text style={[styles.sheetSub, { color: isOpen(current) && isLate(current, nowMs) ? theme.danger : theme.muted }]}>{sheetSub(current)}</Text>
            </View>
            {issued && current.status !== 'annullato' ? (
              <Text style={[styles.help, { color: theme.muted }]}>
                {current.kind === 'nota_credito' ? t('fiscalDocs.creditHelp', { amount: euro(current.total_cents) }) : t('fiscalDocs.help')}
              </Text>
            ) : null}
            <WithholdingCard bookingId={current.booking_id ?? undefined} callId={current.call_id ?? undefined} packageId={current.package_id} />
            {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
            {busy ? <ActivityIndicator color={theme.text} style={styles.spinner} /> : null}
            {issued && current.status !== 'annullato' && !busy ? (
              <>
                <Pressable accessibilityRole="button" onPress={() => void upload('file')} style={[styles.btn, { backgroundColor: theme.accent }]}>
                  <Ionicons name="cloud-upload-outline" size={20} color={theme.onAccent} />
                  <Text style={[styles.btnText, { color: theme.onAccent }]}>{current.file_path ? t('fiscalDocs.replace') : t('fiscalDocs.upload')}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => void upload('photo')} style={[styles.btn, { backgroundColor: theme.bg }]}>
                  <Ionicons name="image-outline" size={20} color={theme.text} />
                  <Text style={[styles.btnText, { color: theme.text }]}>{t('fiscalDocs.uploadPhoto')}</Text>
                </Pressable>
              </>
            ) : null}
            {current.file_path && !busy ? (
              <Pressable accessibilityRole="button" onPress={() => void view()} style={[styles.btn, { backgroundColor: theme.ink }]}>
                <Ionicons name="eye-outline" size={20} color="#FFFFFF" />
                <Text style={[styles.btnText, { color: '#FFFFFF' }]}>{t('fiscalDocs.view')}</Text>
              </Pressable>
            ) : null}
            {!issued && isOpen(current) && isLate(current, nowMs) ? (
              <Pressable accessibilityRole="button" onPress={() => { close(); openDocSupport(current.id); }} style={[styles.btn, { backgroundColor: theme.ink }]}>
                <Text style={[styles.btnText, { color: '#FFFFFF' }]}>{t('fiscalDocs.client.report')}</Text>
              </Pressable>
            ) : null}
            {!issued ? (
              <Pressable accessibilityRole="button" onPress={() => goTo(current)} style={[styles.btn, { backgroundColor: theme.bg }]}>
                <Text style={[styles.btnText, { color: theme.text }]}>{t(current.call_id ? 'transactions.goCall' : 'transactions.goBooking')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </SheetModal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  title: { fontFamily: fonts.semibold, fontSize: 36, letterSpacing: -1.4, lineHeight: 37, marginBottom: 6 },
  intro: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, marginBottom: 14 },
  note: { borderRadius: 22, padding: 14, marginBottom: 10 },
  noteText: { fontFamily: fonts.semibold, fontSize: 14 },
  section: { fontFamily: fonts.semibold, fontSize: 15, paddingHorizontal: 4, marginBottom: 8, marginTop: 4 },
  list: { borderRadius: 30, padding: 6, marginBottom: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10 },
  icon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  rowName: { fontFamily: fonts.semibold, fontSize: 15 },
  rowSub: { fontFamily: fonts.regular, fontSize: 13 },
  empty: { fontFamily: fonts.regular, fontSize: 14, padding: 16, textAlign: 'center' },
  sheet: { borderTopLeftRadius: 40, borderTopRightRadius: 40, padding: 18, paddingBottom: 32, gap: 12, maxWidth: 480, width: '100%', alignSelf: 'center' },
  grabber: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center' },
  sheetHead: { gap: 3 },
  sheetTitle: { fontFamily: fonts.semibold, fontSize: 22, letterSpacing: -0.6 },
  sheetSub: { fontFamily: fonts.medium, fontSize: 14 },
  help: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19 },
  spinner: { paddingVertical: 18 },
  btn: { height: 56, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnText: { fontFamily: fonts.semibold, fontSize: 15 },
});
