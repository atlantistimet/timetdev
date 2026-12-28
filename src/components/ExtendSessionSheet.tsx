import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { PaymentForm } from '@/components/PaymentForm';
import { Pressable } from '@/components/Pressable';
import { SheetModal } from '@/components/SheetModal';
import { ErrorText } from '@/components/ui';
import { formatEuro } from '@/lib/booking';
import { extendOptions, extendPay, extendRequest, loadBookingEnd, loadExtensionRequest, type ExtendOption } from '@/lib/sessions';
import { fonts, useTheme } from '@/theme';

type Pay = { client_secret: string; stripe_account: string; amount_cents: number; minutes: number };

/**
 * Pannello «Aggiungi tempo» di una sessione prenotata, aperto dalla stanza: non copre tutta la schermata.
 * Mostra cosa si può aggiungere (il venditore deve essere libero subito dopo); la scelta diventa una richiesta al venditore,
 * che ha 60 secondi per accettare; se accetta, si passa al pagamento. Quando Stripe conferma il server sposta la fine
 * della prenotazione e il pannello si chiude chiamando `onExtended`. Se rifiuta o non risponde, la durata non cambia.
 */
export function ExtendSessionSheet({ visible, bookingId, endMs, sellerName, onClose, onExtended }: { visible: boolean; bookingId: string; endMs: number; sellerName: string; onClose: () => void; onExtended: (newEnd: number) => void }) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const [options, setOptions] = useState<ExtendOption[] | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [pay, setPay] = useState<Pay | null>(null);
  const [waiting, setWaiting] = useState(false);
  // richiesta mandata al venditore: in attesa → accettata (si paga) / rifiutata / scaduta
  const [req, setReq] = useState<{ id: string; minutes: number; expiresAt: number } | null>(null);
  const [outcome, setOutcome] = useState<'declined' | 'expired' | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const payingRef = useRef(false);
  const endRef = useRef(endMs);
  useEffect(() => {
    endRef.current = endMs;
  }, [endMs]);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    // a ogni apertura si riparte da capo: le opzioni dipendono da chi è libero adesso
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOptions(null);
    setErrorKey(null);
    setPay(null);
    setWaiting(false);
    setBusy(null);
    setReq(null);
    setOutcome(null);
    payingRef.current = false;
    void extendOptions(bookingId).then((res) => {
      if (!alive) return;
      if (res.data) setOptions(res.data.options);
      else setErrorKey(res.errorKey);
    });
    return () => {
      alive = false;
    };
  }, [visible, bookingId]);

  // la scelta manda la richiesta al venditore
  const choose = async (minutes: number) => {
    setBusy(minutes);
    setErrorKey(null);
    setOutcome(null);
    const res = await extendRequest(bookingId, minutes);
    setBusy(null);
    if (res.data) {
      payingRef.current = false;
      setReq({ id: res.data.request_id, minutes, expiresAt: new Date(res.data.expires_at).getTime() });
    } else setErrorKey(res.errorKey);
  };

  // in attesa del venditore: conto alla rovescia e controllo della risposta ogni 2 secondi
  const requestId = req?.id;
  const reqMinutes = req?.minutes ?? 0;
  const reqExpires = req?.expiresAt ?? 0;
  useEffect(() => {
    if (!visible || !requestId || pay) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 500);
    const check = setInterval(() => {
      void loadExtensionRequest(requestId).then(async (r) => {
        if (!r || payingRef.current) return;
        if (r.status === 'accepted') {
          payingRef.current = true;
          const res = await extendPay(requestId);
          if (res.data) {
            setReq(null);
            setPay({ client_secret: res.data.client_secret, stripe_account: res.data.stripe_account, amount_cents: res.data.amount_cents, minutes: reqMinutes });
          } else {
            setReq(null);
            setErrorKey(res.errorKey);
          }
        } else if (r.status === 'declined') {
          setReq(null);
          setOutcome('declined');
        } else if (r.status === 'expired' || r.status === 'canceled' || (r.status === 'pending' && Date.parse(r.expires_at) + 3000 < Date.now())) {
          setReq(null);
          setOutcome('expired');
        }
      });
    }, 2000);
    return () => {
      clearInterval(tick);
      clearInterval(check);
    };
  }, [visible, requestId, pay, reqMinutes, reqExpires]);

  // pagato: si aspetta che il server (webhook) sposti la fine, poi si chiude
  const paid = () => {
    setWaiting(true);
    let tries = 0;
    const poll = setInterval(() => {
      tries += 1;
      void loadBookingEnd(bookingId).then((end) => {
        if (end && end > endRef.current) {
          clearInterval(poll);
          onExtended(end);
          onClose();
        } else if (tries >= 20) {
          clearInterval(poll);
          setWaiting(false);
          setPay(null);
          setErrorKey('session.extend.errors.late');
        }
      });
    }, 1500);
  };

  const fmt = (cents: number) => formatEuro(cents, i18n.language);
  const available = (options ?? []).filter((o) => o.available);

  return (
    <SheetModal visible={visible} onRequestClose={waiting ? () => undefined : onClose}>
      <View style={styles.scrim}>
        <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
          <View style={[styles.grabber, { backgroundColor: theme.fill }]} />
          <Text style={[styles.title, { color: theme.text }]}>{t('session.extend.title')}</Text>
          {waiting ? (
            <Text style={[styles.sub, { color: theme.muted }]}>{t('session.extend.waiting')}</Text>
          ) : req ? (
            <>
              <Text style={[styles.title, { color: theme.text, fontSize: 22 }]}>{t('session.extend.client.waitingTitle', { name: sellerName })}</Text>
              <Text style={[styles.sub, { color: theme.muted }]}>{t('session.extend.client.waitingBody', { minutes: req.minutes })}</Text>
              <Text style={[styles.sub, { color: theme.text }]}>{t('session.extend.client.countdown', { seconds: Math.max(0, Math.ceil((req.expiresAt - now) / 1000)) })}</Text>
            </>
          ) : pay ? (
            <>
              <Text style={[styles.sub, { color: theme.muted }]}>{t('session.extend.payBody', { minutes: pay.minutes, amount: fmt(pay.amount_cents) })}</Text>
              <PaymentForm
                clientSecret={pay.client_secret}
                stripeAccount={pay.stripe_account}
                onPaid={paid}
                onFailed={() => {
                  setPay(null);
                  setErrorKey('session.extend.errors.declined');
                }}
              />
            </>
          ) : outcome ? (
            <>
              <Text style={[styles.sub, { color: theme.text }]}>{t(`session.extend.client.${outcome}`, { name: sellerName })}</Text>
              <Pressable accessibilityRole="button" onPress={() => setOutcome(null)} style={[styles.close, { backgroundColor: theme.accent }]}>
                <Text style={[styles.closeText, { color: theme.onAccent }]}>{t('session.extend.client.again')}</Text>
              </Pressable>
            </>
          ) : options === null && !errorKey ? (
            <Text style={[styles.sub, { color: theme.muted }]}>{t('session.extend.loading')}</Text>
          ) : (
            <>
              {available.length > 0 ? <Text style={[styles.sub, { color: theme.muted }]}>{t('session.extend.body')}</Text> : null}
              {options && available.length === 0 && !errorKey ? <Text style={[styles.sub, { color: theme.muted }]}>{t('session.extend.noneFree')}</Text> : null}
              <View style={styles.row}>
                {available.map((o) => (
                  <Pressable key={o.minutes} accessibilityRole="button" disabled={busy !== null} onPress={() => void choose(o.minutes)} style={[styles.chip, { backgroundColor: theme.bg, opacity: busy !== null && busy !== o.minutes ? 0.5 : 1 }]}>
                    <Text style={[styles.min, { color: theme.text }]}>{`+${o.minutes}'`}</Text>
                    <Text style={[styles.sub, { color: theme.muted }]}>{fmt(o.amount_cents)}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
          {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
          {waiting ? null : (
            <Pressable accessibilityRole="button" onPress={onClose} style={[styles.close, { backgroundColor: theme.bg }]}>
              <Text style={[styles.closeText, { color: theme.text }]}>{t('common.close')}</Text>
            </Pressable>
          )}
        </View>
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 40, borderTopRightRadius: 40, padding: 22, paddingBottom: 32, gap: 14, maxWidth: 480, width: '100%', alignSelf: 'center' },
  grabber: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center' },
  title: { fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -1 },
  sub: { fontFamily: fonts.regular, fontSize: 14 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: { flexGrow: 1, minWidth: 90, borderRadius: 22, paddingVertical: 14, alignItems: 'center', gap: 2 },
  min: { fontFamily: fonts.semibold, fontSize: 20 },
  close: { height: 52, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  closeText: { fontFamily: fonts.semibold, fontSize: 15 },
});
