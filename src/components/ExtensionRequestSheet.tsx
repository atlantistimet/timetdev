import { useEffect, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { Pressable } from '@/components/Pressable';
import { ErrorText } from '@/components/ui';
import { formatEuro } from '@/lib/booking';
import { extendRespond, type ExtensionRequest } from '@/lib/sessions';
import { fonts, useTheme } from '@/theme';

export type ExtensionOutcome = 'accepted' | 'declined' | 'expired';

/**
 * Scheda del venditore: il cliente chiede di aggiungere tempo alla sessione in corso. Il venditore ha 60 secondi per rispondere
 * (poi la richiesta scade e la durata resta quella prenotata). Mostra quanto si aggiunge, la fine stimata, l'ulteriore incasso,
 * l'incasso e la durata totali. Accettando, il cliente passa al pagamento; il tempo si aggiunge quando paga.
 */
export function ExtensionRequestSheet({ request, name, avatar, seed, onDone }: { request: ExtensionRequest | null; name: string; avatar: string | null; seed?: string; onDone: (outcome: ExtensionOutcome) => void }) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const doneRef = useRef<string | null>(null);

  const requestId = request?.id ?? null;
  useEffect(() => {
    // ogni richiesta nuova riparte da capo
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBusy(false);
    setErrorKey(null);
    doneRef.current = null;
    setNow(Date.now());
    if (!requestId) return;
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, [requestId]);

  const expiresMs = request ? Date.parse(request.expires_at) : 0;
  const createdMs = request ? expiresMs - 60_000 : 0;
  const msLeft = Math.max(0, expiresMs - now);
  useEffect(() => {
    if (!request || msLeft > 0 || doneRef.current) return;
    doneRef.current = request.id;
    onDone('expired');
  }, [request, msLeft, onDone]);

  if (!request) return null;

  const respond = async (accept: boolean) => {
    if (busy || doneRef.current) return;
    setBusy(true);
    setErrorKey(null);
    const res = await extendRespond(request.id, accept);
    if (res.data) {
      doneRef.current = request.id;
      onDone(accept ? 'accepted' : 'declined');
      return;
    }
    setBusy(false);
    if (res.errorKey === 'session.extend.errors.request_closed' || res.errorKey === 'session.extend.errors.slot_unavailable') {
      doneRef.current = request.id;
      onDone('expired');
    } else setErrorKey(res.errorKey);
  };

  const fmt = (cents: number) => formatEuro(cents, i18n.language);
  const clock = (ms: number) => new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
  const dur = (min: number) => {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return h > 0 && m > 0 ? t('session.extend.request.durationHM', { h, m }) : h > 0 ? t('session.extend.request.durationH', { h }) : t('session.extend.request.durationM', { m });
  };
  const fraction = createdMs > 0 ? Math.min(1, Math.max(0, msLeft / (expiresMs - createdMs))) : 0;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => undefined}>
      <View style={[styles.scrim, { backgroundColor: theme.scrim }]}>
        <View style={[styles.card, { backgroundColor: theme.surface }]}>
          <View style={styles.head}>
            <Avatar name={name} path={avatar} size={52} seed={seed} />
            <Text style={[styles.from, { color: theme.muted }]}>{t('session.extend.request.from', { name })}</Text>
            <Text style={[styles.big, { color: theme.text }]}>{t('session.extend.request.plus', { minutes: request.minutes })}</Text>
            <Text style={[styles.sub, { color: theme.muted }]}>
              {t('session.extend.request.endAt', { time: clock(Date.parse(request.new_ends_at)), total: dur(request.total_minutes) })}
            </Text>
          </View>
          <View style={styles.boxes}>
            <View style={[styles.box, { backgroundColor: theme.bg }]}>
              <Text style={[styles.boxLabel, { color: theme.muted }]}>{t('session.extend.request.extraIncome')}</Text>
              <Text style={[styles.boxValue, { color: theme.text }]}>{`+ ${fmt(request.extra_income_cents)}`}</Text>
            </View>
            <View style={[styles.box, { backgroundColor: theme.bg }]}>
              <Text style={[styles.boxLabel, { color: theme.muted }]}>{t('session.extend.request.totalIncome')}</Text>
              <Text style={[styles.boxValue, { color: theme.text }]}>{fmt(request.total_income_cents)}</Text>
            </View>
          </View>
          <View style={[styles.track, { backgroundColor: theme.fill }]}>
            <View style={[styles.bar, { backgroundColor: theme.ink, width: `${fraction * 100}%` }]} />
          </View>
          <Text style={[styles.count, { color: theme.muted }]}>{t('session.extend.request.countdown', { seconds: Math.ceil(msLeft / 1000) })}</Text>
          {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
          <View style={styles.row}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void respond(false)} style={[styles.btn, { backgroundColor: theme.bg, opacity: busy ? 0.6 : 1 }]}>
              <Text style={[styles.btnText, { color: theme.text }]}>{t('session.extend.request.decline')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void respond(true)} style={[styles.btn, { backgroundColor: theme.accent, opacity: busy ? 0.6 : 1 }]}>
              <Text style={[styles.btnText, { color: theme.onAccent }]}>{t('session.extend.request.accept')}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'center', padding: 16 },
  card: { borderRadius: 32, padding: 22, gap: 14, maxWidth: 420, width: '100%', alignSelf: 'center' },
  head: { alignItems: 'center', gap: 4 },
  from: { fontFamily: fonts.medium, fontSize: 14, marginTop: 6 },
  big: { fontFamily: fonts.semibold, fontSize: 38, letterSpacing: -1.5 },
  sub: { fontFamily: fonts.regular, fontSize: 13, textAlign: 'center' },
  boxes: { flexDirection: 'row', gap: 8 },
  box: { flex: 1, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, gap: 2 },
  boxLabel: { fontFamily: fonts.regular, fontSize: 12 },
  boxValue: { fontFamily: fonts.semibold, fontSize: 18 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  bar: { height: '100%', borderRadius: 2 },
  count: { fontFamily: fonts.regular, fontSize: 12, textAlign: 'center' },
  row: { flexDirection: 'row', gap: 10 },
  btn: { flex: 1, height: 54, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: fonts.semibold, fontSize: 15 },
});
