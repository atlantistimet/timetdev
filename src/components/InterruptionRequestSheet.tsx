import { useEffect, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { Pressable } from '@/components/Pressable';
import { ErrorText } from '@/components/ui';
import { formatEuro } from '@/lib/booking';
import { interruptRespond, type InterruptionRequest } from '@/lib/sessions';
import { fonts, useTheme } from '@/theme';

export type InterruptionOutcome = 'accepted' | 'declined' | 'expired';

/**
 * Scheda di chi riceve la richiesta di interrompere la sessione (migrazione 0064): 60 secondi per accettare o rifiutare, stesso schema
 * della richiesta di tempo in più. Mostra cosa succede se accetta: al venditore quanto incassa, al cliente quanto gli torna.
 * Accettando la sessione finisce subito; rifiutando o lasciando scadere la sessione continua.
 */
export function InterruptionRequestSheet({
  request, role, name, avatar, seed, onDone,
}: {
  request: InterruptionRequest | null; role: 'client' | 'seller'; name: string; avatar: string | null; seed?: string; onDone: (outcome: InterruptionOutcome) => void;
}) {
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
    const res = await interruptRespond(request.id, accept);
    if (res.data) {
      doneRef.current = request.id;
      onDone(accept ? 'accepted' : 'declined');
      return;
    }
    setBusy(false);
    if (res.errorKey === 'session.interrupt.errors.request_closed') {
      doneRef.current = request.id;
      onDone('expired');
    } else setErrorKey(res.errorKey);
  };

  const fmt = (cents: number) => formatEuro(cents, i18n.language);
  const fraction = Math.min(1, Math.max(0, msLeft / 60_000));
  // il venditore vede quanto incassa, il cliente quanto gli torna
  const amount = role === 'seller' ? request.charge_cents : request.refund_cents;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => undefined}>
      <View style={[styles.scrim, { backgroundColor: theme.scrim }]}>
        <View style={[styles.card, { backgroundColor: theme.surface }]}>
          <View style={styles.head}>
            <Avatar name={name} path={avatar} size={52} seed={seed} />
            <Text style={[styles.from, { color: theme.muted }]}>{t('session.interrupt.request.from', { name })}</Text>
            <Text style={[styles.big, { color: theme.text }]}>{fmt(amount)}</Text>
            <Text style={[styles.sub, { color: theme.muted }]}>{t(role === 'seller' ? 'session.interrupt.request.youKeep' : 'session.interrupt.request.youGetBack')}</Text>
            <Text style={[styles.sub, { color: theme.muted }]}>{t('session.interrupt.request.minutes', { used: request.used_minutes, total: request.booked_minutes })}</Text>
          </View>
          <View style={[styles.track, { backgroundColor: theme.fill }]}>
            <View style={[styles.bar, { backgroundColor: theme.ink, width: `${fraction * 100}%` }]} />
          </View>
          <Text style={[styles.count, { color: theme.muted }]}>{t('session.interrupt.request.countdown', { seconds: Math.ceil(msLeft / 1000) })}</Text>
          {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
          <View style={styles.row}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void respond(false)} style={[styles.btn, { backgroundColor: theme.bg, opacity: busy ? 0.6 : 1 }]}>
              <Text style={[styles.btnText, { color: theme.text }]}>{t('session.interrupt.request.decline')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void respond(true)} style={[styles.btn, { backgroundColor: theme.accent, opacity: busy ? 0.6 : 1 }]}>
              <Text style={[styles.btnText, { color: theme.onAccent }]}>{t('session.interrupt.request.accept')}</Text>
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
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  bar: { height: '100%', borderRadius: 2 },
  count: { fontFamily: fonts.regular, fontSize: 12, textAlign: 'center' },
  row: { flexDirection: 'row', gap: 10 },
  btn: { flex: 1, height: 54, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: fonts.semibold, fontSize: 15 },
});
