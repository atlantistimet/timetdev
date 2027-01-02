import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable } from '@/components/Pressable';
import { SheetModal } from '@/components/SheetModal';
import { ErrorText } from '@/components/ui';
import { formatEuro } from '@/lib/booking';
import { interruptCancel, interruptPreview, interruptRequest, loadInterruptionRequest, type InterruptQuote } from '@/lib/sessions';
import { fonts, useTheme } from '@/theme';

// stesso rosso del tasto con la cornetta barrata
const RED = '#D93A3F';

type Step = 'choice' | 'quote' | 'waiting' | 'outcome';
type Outcome = 'accepted' | 'declined' | 'expired';

/**
 * Foglio «Interrompi la sessione» (migrazione 0064), per chi chiede. Nella stanza online si apre dal tasto rosso e offre due scelte
 * («Esci un attimo» o «Interrompi»); nella sessione di persona parte direttamente dal conto. Il conto è quello che il server fisserà
 * alla richiesta: minuti usati, cosa incassa il venditore, cosa torna al cliente. Poi la richiesta parte e l'altra persona ha 60 secondi:
 * qui si aspetta la risposta (si può ritirare). Se accetta, `onInterrupted` dice alla schermata che la sessione è finita.
 */
export function InterruptSheet({
  visible, bookingId, role, otherName, inPerson, onClose, onLeave, onInterrupted,
}: {
  visible: boolean; bookingId: string; role: 'client' | 'seller'; otherName: string; inPerson?: boolean;
  onClose: () => void; onLeave?: () => void; onInterrupted: () => void;
}) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const [step, setStep] = useState<Step>('quote');
  const [quote, setQuote] = useState<InterruptQuote | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [req, setReq] = useState<{ id: string; expiresAt: number } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const doneRef = useRef(false);

  // chi apre il foglio passa funzioni nuove a ogni disegno: si tiene l'ultima in un riferimento, così gli intervalli non ripartono
  const interruptedRef = useRef(onInterrupted);
  useEffect(() => {
    interruptedRef.current = onInterrupted;
  }, [onInterrupted]);
  const finish = useCallback((result: Outcome) => {
    if (doneRef.current) return;
    doneRef.current = true;
    setOutcome(result);
    setStep('outcome');
    if (result === 'accepted') interruptedRef.current();
  }, []);

  const loadQuote = () => {
    setQuote(null);
    setErrorKey(null);
    void interruptPreview(bookingId).then((res) => {
      if (res.data) setQuote(res.data);
      else setErrorKey(res.errorKey);
    });
  };

  // a ogni apertura si riparte da capo (nella stanza dalla scelta, di persona dal conto)
  const hasLeave = !!onLeave; // solo la presenza conta: una funzione nuova a ogni disegno non deve azzerare il foglio
  useEffect(() => {
    if (!visible) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStep(hasLeave ? 'choice' : 'quote');
    setErrorKey(null);
    setBusy(false);
    setReq(null);
    setOutcome(null);
    setQuote(null);
    doneRef.current = false;
    if (!hasLeave) {
      let alive = true;
      void interruptPreview(bookingId).then((res) => {
        if (!alive) return;
        if (res.data) setQuote(res.data);
        else setErrorKey(res.errorKey);
      });
      return () => {
        alive = false;
      };
    }
  }, [visible, bookingId, hasLeave]);

  // si segue la risposta: ogni 2 secondi si rilegge la richiesta; a 60 secondi scade
  const requestId = req?.id ?? null;
  useEffect(() => {
    if (step !== 'waiting' || !requestId) return;
    const tick = setInterval(() => setNow(Date.now()), 500);
    const poll = setInterval(() => {
      void loadInterruptionRequest(requestId).then((r) => {
        if (!r || doneRef.current || r.status === 'pending') return;
        if (r.status === 'accepted' || r.status === 'declined' || r.status === 'expired') finish(r.status);
      });
    }, 2000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [step, requestId, finish]);
  const expiresAt = req?.expiresAt ?? 0;
  useEffect(() => {
    if (step !== 'waiting' || !expiresAt || doneRef.current || now < expiresAt + 2000) return;
    finish('expired');
  }, [step, expiresAt, now, finish]);

  const send = async () => {
    if (busy) return;
    setBusy(true);
    setErrorKey(null);
    const res = await interruptRequest(bookingId);
    setBusy(false);
    if (res.data) {
      setReq({ id: res.data.request_id, expiresAt: Date.parse(res.data.expires_at) });
      setNow(Date.now());
      setStep('waiting');
    } else setErrorKey(res.errorKey);
  };
  const withdraw = async () => {
    if (!req || doneRef.current) return;
    doneRef.current = true;
    await interruptCancel(req.id);
    onClose();
  };

  const fmt = (cents: number) => formatEuro(cents, i18n.language);
  const secondsLeft = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const lockClose = step === 'waiting';

  return (
    <SheetModal visible={visible} onRequestClose={lockClose ? () => undefined : onClose}>
      <View style={styles.scrim}>
        <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
          <View style={[styles.grabber, { backgroundColor: theme.fill }]} />
          {step === 'choice' ? (
            <>
              <Text style={[styles.title, { color: theme.text }]}>{t('session.interrupt.choice.title')}</Text>
              <Text style={[styles.sub, { color: theme.muted }]}>{t(inPerson ? 'session.interrupt.choice.bodyInPerson' : 'session.interrupt.choice.body', { name: otherName })}</Text>
              <Pressable accessibilityRole="button" onPress={() => { onClose(); onLeave?.(); }} style={[styles.option, { backgroundColor: theme.bg }]}>
                <Ionicons name="exit-outline" size={24} color={theme.text} />
                <View style={styles.optionText}>
                  <Text style={[styles.optionTitle, { color: theme.text }]}>{t(inPerson ? 'session.interrupt.choice.leaveInPerson' : 'session.interrupt.choice.leave')}</Text>
                  <Text style={[styles.optionHint, { color: theme.muted }]}>{t(inPerson ? 'session.interrupt.choice.leaveInPersonHint' : 'session.interrupt.choice.leaveHint')}</Text>
                </View>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => { setStep('quote'); loadQuote(); }} style={[styles.option, { backgroundColor: RED }]}>
                <Ionicons name="stop-circle-outline" size={24} color="#FFFFFF" />
                <View style={styles.optionText}>
                  <Text style={[styles.optionTitle, { color: '#FFFFFF' }]}>{t('session.interrupt.choice.interrupt')}</Text>
                  <Text style={[styles.optionHint, { color: '#FFFFFF', opacity: 0.8 }]}>{t('session.interrupt.choice.interruptHint', { name: otherName })}</Text>
                </View>
              </Pressable>
              {role === 'seller' ? <Text style={[styles.sub, { color: theme.muted }]}>{t('session.interrupt.choice.sellerAlternative', { name: otherName })}</Text> : null}
              <Pressable accessibilityRole="button" onPress={onClose} style={[styles.close, { backgroundColor: theme.bg }]}>
                <Text style={[styles.closeText, { color: theme.text }]}>{t('common.cancel')}</Text>
              </Pressable>
            </>
          ) : step === 'quote' ? (
            <>
              <Text style={[styles.title, { color: theme.text }]}>{t('session.interrupt.quote.title')}</Text>
              <Text style={[styles.sub, { color: theme.muted }]}>{t('session.interrupt.quote.body', { name: otherName })}</Text>
              {quote ? (
                <>
                  <View style={[styles.box, { backgroundColor: theme.bg }]}>
                    <Line label={t('session.interrupt.quote.used')} value={t('session.interrupt.quote.usedValue', { used: quote.used_minutes, total: quote.booked_minutes })} />
                    <Line label={role === 'client' ? t('session.interrupt.quote.otherKeeps', { name: otherName }) : t('session.interrupt.quote.youKeep')} value={fmt(quote.charge_cents)} />
                    <Line label={role === 'client' ? t('session.interrupt.quote.youGetBack') : t('session.interrupt.quote.otherGetsBack', { name: otherName })} value={fmt(quote.refund_cents)} />
                  </View>
                  <Text style={[styles.sub, { color: theme.muted }]}>{t(`session.interrupt.quote.rule.${quote.rule}`)}</Text>
                </>
              ) : errorKey ? null : (
                <Text style={[styles.sub, { color: theme.muted }]}>{t('session.interrupt.quote.loading')}</Text>
              )}
              {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
              {quote ? (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => void send()} style={[styles.primary, { backgroundColor: RED, opacity: busy ? 0.6 : 1 }]}>
                  <Text style={[styles.primaryText, { color: '#FFFFFF' }]}>{t('session.interrupt.quote.send')}</Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" onPress={onClose} style={[styles.close, { backgroundColor: theme.bg }]}>
                <Text style={[styles.closeText, { color: theme.text }]}>{t('common.cancel')}</Text>
              </Pressable>
            </>
          ) : step === 'waiting' ? (
            <>
              <Text style={[styles.title, { color: theme.text, fontSize: 24 }]}>{t('session.interrupt.waiting.title', { name: otherName })}</Text>
              <Text style={[styles.sub, { color: theme.muted }]}>{t('session.interrupt.waiting.body')}</Text>
              <Text style={[styles.sub, { color: theme.text }]}>{t('session.interrupt.waiting.countdown', { seconds: secondsLeft })}</Text>
              <Pressable accessibilityRole="button" onPress={() => void withdraw()} style={[styles.close, { backgroundColor: theme.bg }]}>
                <Text style={[styles.closeText, { color: theme.text }]}>{t('session.interrupt.waiting.withdraw')}</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={[styles.title, { color: theme.text, fontSize: 24 }]}>{t(`session.interrupt.outcome.${outcome ?? 'expired'}Title`)}</Text>
              <Text style={[styles.sub, { color: theme.muted }]}>{t(`session.interrupt.outcome.${outcome ?? 'expired'}`, { name: otherName })}</Text>
              <Pressable accessibilityRole="button" onPress={onClose} style={[styles.primary, { backgroundColor: theme.accent }]}>
                <Text style={[styles.primaryText, { color: theme.onAccent }]}>{t('common.close')}</Text>
              </Pressable>
            </>
          )}
        </View>
      </View>
    </SheetModal>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <View style={styles.line}>
      <Text style={[styles.lineLabel, { color: theme.text }]}>{label}</Text>
      <Text style={[styles.lineValue, { color: theme.text }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 40, borderTopRightRadius: 40, padding: 22, paddingBottom: 32, gap: 14, maxWidth: 480, width: '100%', alignSelf: 'center' },
  grabber: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center' },
  title: { fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -1 },
  sub: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  option: { minHeight: 64, borderRadius: 36, paddingHorizontal: 20, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 14 },
  optionText: { flex: 1, gap: 1 },
  optionTitle: { fontFamily: fonts.semibold, fontSize: 16 },
  optionHint: { fontFamily: fonts.medium, fontSize: 12 },
  box: { borderRadius: 20, paddingVertical: 8, paddingHorizontal: 16 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingVertical: 7, gap: 12 },
  lineLabel: { fontFamily: fonts.regular, fontSize: 15, flexShrink: 1 },
  lineValue: { fontFamily: fonts.semibold, fontSize: 15 },
  primary: { height: 56, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: fonts.semibold, fontSize: 16 },
  close: { height: 52, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  closeText: { fontFamily: fonts.semibold, fontSize: 15 },
});
