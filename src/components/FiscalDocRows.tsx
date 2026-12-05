import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { docTypeKey, isAvailable, isLate, isOpen, listDocsFor, openDocFile, openDocSupport, type FiscalDoc } from '@/lib/fiscal-docs';
import { fonts, useTheme } from '@/theme';

type Loaded = { docs: FiscalDoc[]; nowMs: number };

/**
 * Documento fiscale di una prenotazione o di una chiamata (anche del pacchetto e delle mance).
 * Cliente: in arrivo / disponibile («Apri») / in ritardo («Segnala»). Venditore: da caricare («Carica») o caricato («Apri»).
 */
export function FiscalDocRows({ bookingId, callId, packageId }: { bookingId?: string; callId?: string; packageId?: string | null }) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const docs = await listDocsFor({ bookingId, callId, packageId });
      if (alive) setLoaded({ docs: docs.filter((d) => d.status !== 'annullato'), nowMs: Date.now() });
    })();
    return () => {
      alive = false;
    };
  }, [bookingId, callId, packageId]);

  if (!loaded || loaded.docs.length === 0) return null;
  const day = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: 'numeric', month: 'long' });
  const typeOf = (d: FiscalDoc) => t(`fiscalDocs.type.${docTypeKey(d)}`);

  const open = async (d: FiscalDoc) => setFailed(!(await openDocFile(d)));

  const item = (d: FiscalDoc, i: number) => {
    const late = isOpen(d) && isLate(d, loaded.nowMs);
    const available = isAvailable(d);
    const seller = d.role === 'seller';
    const title = available ? typeOf(d) : seller ? t('fiscalDocs.seller.todo', { type: typeOf(d) }) : t(late ? 'fiscalDocs.client.late' : 'fiscalDocs.client.pending', { type: typeOf(d) });
    const sub = available
      ? t('fiscalDocs.client.availableSub', { name: d.other_name, date: day(d.released_at ?? d.created_at) })
      : seller
        ? t(late ? 'fiscalDocs.late' : 'fiscalDocs.due', { date: day(d.due_at) })
        : late
          ? t('fiscalDocs.client.lateSub', { date: day(d.due_at) })
          : t('fiscalDocs.client.pendingSub', { name: d.other_name, date: day(d.due_at) });
    const action = available
      ? { label: t('fiscalDocs.client.download'), onPress: () => void open(d), dark: true }
      : seller
        ? { label: t('fiscalDocs.seller.upload'), onPress: () => router.push({ pathname: '/documents', params: { doc: d.id } }), dark: false }
        : late
          ? { label: t('fiscalDocs.client.report'), onPress: () => openDocSupport(d.id), dark: true }
          : null;
    return (
      <View key={d.id} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.fill }]}>
        <View style={[styles.icon, { backgroundColor: available ? theme.successSoft : late ? theme.errorSoft : theme.bg }]}>
          <Ionicons name={available ? 'document-text' : late ? 'alert-circle-outline' : 'time-outline'} size={20} color={available ? theme.success : late ? theme.danger : theme.text} />
        </View>
        <View style={styles.flex}>
          <Text style={[styles.title, { color: theme.text }]} numberOfLines={2}>
            {title}
          </Text>
          <Text style={[styles.sub, { color: late ? theme.danger : theme.muted }]} numberOfLines={2}>
            {sub}
          </Text>
        </View>
        {action ? (
          <Pressable accessibilityRole="button" onPress={action.onPress} style={[styles.btn, { backgroundColor: action.dark ? theme.ink : theme.accent }]}>
            <Text style={[styles.btnText, { color: action.dark ? '#FFFFFF' : theme.onAccent }]}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: theme.muted }]}>{t('fiscalDocs.client.section')}</Text>
      <View style={[styles.card, { backgroundColor: theme.surface }]}>{loaded.docs.map(item)}</View>
      {failed ? <Text style={[styles.sub, { color: theme.danger, marginLeft: 6 }]}>{t('errors.generic')}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  label: { fontFamily: fonts.semibold, fontSize: 13, marginLeft: 6 },
  card: { borderRadius: 22, padding: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10 },
  icon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1, minWidth: 0 },
  title: { fontFamily: fonts.semibold, fontSize: 15 },
  sub: { fontFamily: fonts.regular, fontSize: 13 },
  btn: { height: 36, paddingHorizontal: 14, borderRadius: 999, justifyContent: 'center' },
  btnText: { fontFamily: fonts.semibold, fontSize: 14 },
});
