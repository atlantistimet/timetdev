import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { CallChat } from '@/components/CallChat';
import { CallRoom } from '@/components/CallRoom';
import { ExtendSessionSheet } from '@/components/ExtendSessionSheet';
import { ExtensionRequestSheet, type ExtensionOutcome } from '@/components/ExtensionRequestSheet';
import { InterruptionRequestSheet, type InterruptionOutcome } from '@/components/InterruptionRequestSheet';
import { InterruptSheet } from '@/components/InterruptSheet';
import { RoomClock } from '@/components/RoomClock';
import { Button, ErrorText, LoadingView } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { bookingRoomToken, extendOptions, loadBookingEnd, loadPendingExtensionRequest, loadPendingInterruption, loadSession, type ExtensionRequest, type InterruptionRequest } from '@/lib/sessions';
import { supabase } from '@/lib/supabase';
import { fonts, useTheme } from '@/theme';

/** Tempo trascorso: m:ss, oppure h:mm:ss oltre l'ora. */
const hms = (seconds: number) => (seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * Stanza video di una sessione online prenotata (slot, a tempo, a blocchi, pacchetto): stessa stanza, stessi comandi e stessa
 * conferma di uscita delle chiamate al minuto. Cambia solo che qui il tempo è quello prenotato e uscire non chiude per l'altra persona.
 */
export default function BookingRoomScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const me = session?.user.id ?? '';
  const [room, setRoom] = useState<{ url: string; token: string } | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [other, setOther] = useState<{ name: string; avatar: string | null; id: string } | null>(null);
  const [myName, setMyName] = useState('');
  const [times, setTimes] = useState<{ start: number; end: number } | null>(null);
  const [timed, setTimed] = useState(false); // sessione a tempo (durata scelta) o a blocchi/pacchetto (durata fissa)
  const [now, setNow] = useState(() => Date.now());
  const [tries, setTries] = useState(0);
  const [hangupOpen, setHangupOpen] = useState(false); // il tasto rosso: «Esci un attimo» o «Interrompi la sessione»
  const [extendOpen, setExtendOpen] = useState(false);
  const [canExtend, setCanExtend] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [isSeller, setIsSeller] = useState(false);
  const [incoming, setIncoming] = useState<ExtensionRequest | null>(null);
  const [incomingStop, setIncomingStop] = useState<InterruptionRequest | null>(null);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    void loadSession(id).then((s) => {
      if (!alive || !s) return;
      const mine = s.client_id === me ? s.client : s.seller;
      const p = s.client_id === me ? { id: s.seller_id, ...s.seller } : { id: s.client_id, ...s.client };
      setOther({ name: p.full_name ?? '', avatar: p.avatar_path, id: p.id });
      setMyName(mine.full_name ?? '');
      setTimes({ start: new Date(s.starts_at).getTime(), end: new Date(s.ends_at).getTime() });
      setIsSeller(s.seller_id === me);
      if (s.service_id) void supabase.from('services').select('pricing').eq('id', s.service_id).maybeSingle().then(({ data }) => alive && setTimed((data as { pricing?: string } | null)?.pricing === 'timed'));
    });
    return () => {
      alive = false;
    };
  }, [id, me]);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    void bookingRoomToken(id).then((res) => {
      if (!alive) return;
      if (res.data) setRoom({ url: res.data.url, token: res.data.token });
      else setErrorKey(res.errorKey);
    });
    return () => {
      alive = false;
    };
  }, [id, tries]);

  // la fine può spostarsi (qualcuno aggiunge tempo): si rilegge ogni 15 secondi e lo si dice con una riga
  const endRef = useRef(0);
  useEffect(() => {
    endRef.current = times?.end ?? 0;
  }, [times?.end]);
  const applyEnd = useCallback((end: number) => {
    if (end === endRef.current) return;
    const longer = end > endRef.current;
    endRef.current = end;
    setTimes((cur) => (cur ? { ...cur, end } : cur));
    if (longer) setNote(t('session.extend.extended'));
  }, [t]);
  useEffect(() => {
    if (!id) return;
    const poll = setInterval(() => void loadBookingEnd(id).then((end) => end && applyEnd(end)), 5_000);
    return () => clearInterval(poll);
  }, [id, applyEnd]);
  useEffect(() => {
    if (!note) return;
    const hide = setTimeout(() => setNote(null), 7000);
    return () => clearTimeout(hide);
  }, [note]);
  // il venditore: se il cliente chiede tempo in più, la scheda compare entro pochi secondi (la richiesta vale 60 secondi)
  useEffect(() => {
    if (!id || !isSeller) return;
    let alive = true;
    const look = () => void loadPendingExtensionRequest(id).then((r) => alive && r && setIncoming((cur) => (cur?.id === r.id ? cur : r)));
    look();
    const poll = setInterval(look, 3000);
    return () => {
      alive = false;
      clearInterval(poll);
    };
  }, [id, isSeller]);
  // una richiesta di interruzione dell'altra persona compare entro pochi secondi (vale 60 secondi)
  useEffect(() => {
    if (!id || !me) return;
    let alive = true;
    const look = () => void loadPendingInterruption(id).then((r) => alive && r && r.requested_by !== me && setIncomingStop((cur) => (cur?.id === r.id ? cur : r)));
    look();
    const poll = setInterval(look, 3000);
    return () => {
      alive = false;
      clearInterval(poll);
    };
  }, [id, me]);
  const stopDone = useCallback(
    (outcome: InterruptionOutcome) => {
      setIncomingStop(null);
      if (outcome === 'accepted') applyEnd(Date.now());
    },
    [applyEnd],
  );
  const requestDone = useCallback(
    (outcome: ExtensionOutcome) => {
      setIncoming(null);
      if (outcome !== 'accepted') setNote(t(`session.extend.request.${outcome}`));
    },
    [t],
  );
  // il «+» c'è solo per il cliente e solo se la sessione si può prolungare (il server lo dice)
  const clientView = !!me && !!other && !isSeller && !!times;
  const endMs = times?.end;
  useEffect(() => {
    if (!id || !clientView) return;
    let alive = true;
    void extendOptions(id).then((res) => alive && setCanExtend(!!res.data && res.data.options.length > 0));
    return () => {
      alive = false;
    };
  }, [id, clientView, endMs]);

  const leave = useCallback(() => (router.canGoBack() ? router.back() : router.replace('/bookings')), []);
  // linea caduta: ci si ricollega con un nuovo token (reason 2 = stessa identità aperta altrove, non si riprova)
  const reconnect = (reason?: number) => {
    if (reason === 2 || ended) return;
    setRoom(null);
    setTimeout(() => setTries((n) => n + 1), 1500);
  };

  // a fine sessione la stanza si chiude: niente riconnessioni e niente rientri
  const ended = !!times && now >= times.end;
  const secondsLeft = times ? Math.max(0, Math.floor((times.end - now) / 1000)) : null;
  const progress = times && times.end > times.start ? Math.min(1, Math.max(0, (now - times.start) / (times.end - times.start))) : 0;
  // in alto: tempo trascorso dall'inizio, con i secondi. Sul desktop, nelle sessioni a blocchi, «trascorso / totale» con la linea del tempo sotto.
  const elapsed = times ? Math.max(0, Math.floor((now - times.start) / 1000)) : 0;
  const total = times ? Math.max(0, Math.floor((times.end - times.start) / 1000)) : 0;
  const showTotal = Platform.OS === 'web' && !timed;
  const timerPill =
    secondsLeft !== null ? (
      <RoomClock
        elapsed={hms(Math.min(elapsed, total))}
        total={showTotal ? hms(total) : undefined}
        right={showTotal ? undefined : t('session.room.label')}
        progress={showTotal ? progress : undefined}
        warn={note ?? (secondsLeft > 0 && secondsLeft < 180 ? t('session.room.endingSoon', { time: mmss(secondsLeft) }) : undefined)}
        onAdd={canExtend && clientView ? () => setExtendOpen(true) : undefined}
        addLabel={t('session.extend.title')}
      />
    ) : null;

  return (
    <View style={[styles.fill, { backgroundColor: theme.ink }]}>
      {ended ? (
        <View style={styles.err}>
          <Text style={[styles.sheetTitle, { color: '#FFFFFF' }]}>{t('session.room.endedTitle')}</Text>
          <Text style={[styles.sheetSub, { color: 'rgba(255,255,255,0.7)' }]}>{t('session.room.endedBody')}</Text>
          <Button title={t('session.room.endedBack')} onPress={() => (id ? router.replace({ pathname: '/session/[id]', params: { id } }) : leave())} />
        </View>
      ) : room ? (
        <CallRoom
          serverUrl={room.url}
          token={room.token}
          onDisconnected={reconnect}
          onHangup={() => setHangupOpen(true)}
          name={other?.name}
          avatarPath={other?.avatar}
          seed={other?.id}
          myName={myName}
          autoClose={false}
          ring={secondsLeft !== null ? { secondsLeft, fraction: 1 - progress } : undefined}
          onAddMinutes={canExtend && clientView ? () => setExtendOpen(true) : undefined}
          chat={other && me ? <CallChat me={me} otherId={other.id} /> : undefined}>
          {timerPill}
        </CallRoom>
      ) : errorKey ? (
        <View style={styles.err}>
          <ErrorText>{t(errorKey)}</ErrorText>
          <Button title={t('common.back')} variant="ghost" onPress={leave} />
        </View>
      ) : (
        <LoadingView />
      )}
      {id && times ? <ExtendSessionSheet visible={extendOpen} bookingId={id} endMs={times.end} sellerName={other?.name ?? ''} onClose={() => setExtendOpen(false)} onExtended={applyEnd} /> : null}
      <ExtensionRequestSheet request={isSeller ? incoming : null} name={other?.name ?? ''} avatar={other?.avatar ?? null} seed={other?.id} onDone={requestDone} />
      {id ? (
        <InterruptSheet
          visible={hangupOpen}
          bookingId={id}
          role={isSeller ? 'seller' : 'client'}
          otherName={other?.name ?? ''}
          onClose={() => setHangupOpen(false)}
          onLeave={leave}
          onInterrupted={() => applyEnd(Date.now())}
        />
      ) : null}
      <InterruptionRequestSheet request={incomingStop} role={isSeller ? 'seller' : 'client'} name={other?.name ?? ''} avatar={other?.avatar ?? null} seed={other?.id} onDone={stopDone} />
    </View>
  );
}

// stessi stili della schermata delle chiamate (call/[id].tsx): se cambiano là, cambiano anche qui
const styles = StyleSheet.create({
  fill: { flex: 1 },
  err: { flex: 1, justifyContent: 'center', padding: 24, gap: 12 },
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 40, borderTopRightRadius: 40, padding: 22, paddingBottom: 32, gap: 14, maxWidth: 480, width: '100%', alignSelf: 'center' },
  grabber: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center' },
  sheetTitle: { fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -1 },
  sheetSub: { fontFamily: fonts.medium, fontSize: 14 },
  btn: { borderRadius: 36, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 10 },
  btnText: { fontFamily: fonts.semibold },
  timerPill: { alignSelf: 'flex-start', minWidth: 150, borderRadius: 22, paddingVertical: 8, paddingHorizontal: 14, gap: 6, backgroundColor: 'rgba(21,21,21,0.62)' },
  timerPillRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  timerPillBig: { fontFamily: fonts.semibold, fontSize: 24, letterSpacing: -1 },
  timerPillPrice: { color: '#FFFFFF', fontFamily: fonts.medium, fontSize: 13 },
  timerPillWarn: { color: '#FDA29B', fontFamily: fonts.medium, fontSize: 12, lineHeight: 16, maxWidth: 220 },
  track: { height: 3, borderRadius: 2, overflow: 'hidden' },
  fillBar: { height: '100%', borderRadius: 2 },
});
