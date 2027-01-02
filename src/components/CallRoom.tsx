import { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, StyleSheet, Text, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import { CallButton, CallLayout } from '@/components/CallLayout';
import { CallRing } from '@/components/CallRing';
import { Body } from '@/components/ui';
import { fonts, useTheme } from '@/theme';
import type { CallRoomProps } from '@/components/call-room.types';
import { useVideoFit } from '@/lib/video-fit';

/** Secondi di attesa prima che il server chiuda la chiamata se l'altra persona non torna (come CALL_STALE_SECONDS sul server). */
const ABSENT_GRACE_SECONDS = 75;

// La libreria nativa non esiste in Expo Go: la si carica solo qui, e solo se c'è.
type LiveKitNative = typeof import('@livekit/react-native');
let lk: LiveKitNative | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  lk = require('@livekit/react-native') as LiveKitNative;
  lk.registerGlobals();
} catch (error) {
  console.warn('LiveKit nativo non disponibile in questa build', error);
  lk = null;
}

function Stage({ lib, onHangup, name, avatarPath, seed, myName, children, chat, onAddMinutes, ring, autoClose = true }: { lib: LiveKitNative; onHangup: () => void } & Pick<CallRoomProps, 'name' | 'avatarPath' | 'seed' | 'myName' | 'children' | 'chat' | 'onAddMinutes' | 'ring' | 'autoClose'>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [chatOpen, setChatOpen] = useState(false);
  // con la tastiera aperta la parte alta (video) si nasconde, così il campo di testo resta visibile
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = lib.useLocalParticipant();
  const room = lib.useRoomContext();
  const remoteCount = lib.useRemoteParticipants().length;
  // da quando l'altra persona non è più nella stanza (null = c'è)
  const [absentSince, setAbsentSince] = useState<number | null>(() => (remoteCount === 0 ? Date.now() : null));
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const gone = () => setAbsentSince(Date.now());
    const back = () => setAbsentSince(null);
    const bus = room as unknown as { on: (event: string, fn: () => void) => void; off: (event: string, fn: () => void) => void };
    bus.on('participantDisconnected', gone);
    bus.on('participantConnected', back);
    return () => {
      bus.off('participantDisconnected', gone);
      bus.off('participantConnected', back);
    };
  }, [room]);
  useEffect(() => {
    if (absentSince === null) return;
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [absentSince]);
  // se l'altra persona è nella stanza il riquadro non si mostra mai, qualunque cosa dicano gli eventi
  const waitLeft = absentSince === null || remoteCount > 0 ? null : Math.max(0, ABSENT_GRACE_SECONDS - Math.floor((tick - absentSince) / 1000));
  const tracks = lib.useTracks(['camera' as never]);
  const refs = tracks.filter((x) => lib.isTrackReference(x));
  const remote = refs.find((x) => !x.participant.isLocal);
  const local = refs.find((x) => x.participant.isLocal);
  // cambio fotocamera: frontale ↔ posteriore; l'anteprima si specchia solo con la frontale
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const flipping = useRef(false);
  const flipCamera = async () => {
    if (flipping.current) return;
    flipping.current = true;
    const track = localParticipant.getTrackPublication('camera' as never)?.videoTrack as { restartTrack?: (o?: { facingMode: string }) => Promise<void> } | undefined;
    const next = facing === 'user' ? 'environment' : 'user';
    try {
      await track?.restartTrack?.({ facingMode: next });
      setFacing(next);
    } catch (error) {
      console.warn('Cambio fotocamera non riuscito', error);
    } finally {
      flipping.current = false;
    }
  };
  const videoFit = useVideoFit((remote as { publication?: { dimensions?: { width: number; height: number } } } | undefined)?.publication);
  const waitText = waitLeft === null ? null : `${Math.floor(waitLeft / 60)}:${String(waitLeft % 60).padStart(2, '0')}`;
  return (
    <CallLayout
      name={name}
      seed={seed}
      avatarPath={avatarPath}
      myName={myName}
      remote={remote ? <View style={StyleSheet.absoluteFill} onLayout={videoFit.onLayout}><lib.VideoTrack trackRef={remote} style={StyleSheet.absoluteFill} objectFit={videoFit.fit} /></View> : null}
      local={local && isCameraEnabled ? <lib.VideoTrack trackRef={local} mirror={facing === 'user'} style={StyleSheet.absoluteFill} objectFit="cover" /> : null}
      timer={children}
      waitCard={
        waitText ? (
          <View style={[styles.waitCard, { backgroundColor: theme.ink }]}>
            <Text style={[styles.waitTitle, { color: theme.accent }]}>{t('calls.otherLost', { name: (name ?? '').split(' ')[0] })}</Text>
            <Text style={[styles.waitSub, { color: theme.inkMuted }]}>{autoClose ? t('calls.otherLostSub', { time: waitText }) : t('calls.otherLostSubOpen')}</Text>
          </View>
        ) : null
      }
      chat={chat}
      chatOpen={chatOpen}
      hideVideo={chatOpen && keyboard}
      controls={
        <>
          <CallButton icon={isMicrophoneEnabled ? 'mic' : 'mic-off'} label={isMicrophoneEnabled ? t('calls.micOff') : t('calls.micOn')} tone={isMicrophoneEnabled ? 'glass' : 'light'} onPress={() => void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)} />
          <CallButton icon={isCameraEnabled ? 'videocam' : 'videocam-off'} label={isCameraEnabled ? t('calls.camOff') : t('calls.camOn')} tone={isCameraEnabled ? 'glass' : 'light'} onPress={() => void localParticipant.setCameraEnabled(!isCameraEnabled)} />
          {isCameraEnabled ? <CallButton icon="camera-reverse" label={t('calls.flipCamera')} tone="glass" onPress={() => void flipCamera()} /> : null}
          {ring ? <CallRing secondsLeft={ring.secondsLeft} fraction={ring.fraction} onPress={onAddMinutes} label={t('calls.addMinutes')} /> : null}
          {chat ? <CallButton icon="chatbubble" label={t('calls.chat')} tone={chatOpen ? 'light' : 'glass'} onPress={() => setChatOpen((v) => !v)} /> : null}
          <CallButton icon="call" label={t('calls.hangup')} tone="danger" wide rotate onPress={onHangup} />
        </>
      }
    />
  );
}

/** Telefono (build di sviluppo): stanza LiveKit nativa con video dell'altra persona, la tua anteprima e i comandi. */
export function CallRoom({ serverUrl, token, onDisconnected, onHangup, name, avatarPath, seed, myName, children, chat, onAddMinutes, ring, autoClose }: CallRoomProps) {
  const { t } = useTranslation();
  const [audioReady, setAudioReady] = useState(false);

  useEffect(() => {
    if (!lk) return;
    let alive = true;
    void lk.AudioSession.startAudioSession().then(() => {
      if (alive) setAudioReady(true);
    });
    return () => {
      alive = false;
      void lk?.AudioSession.stopAudioSession();
    };
  }, []);

  if (!lk) return <Body muted>{t('calls.nativeNotReady')}</Body>;
  if (!audioReady) return null;
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <lk.LiveKitRoom serverUrl={serverUrl} token={token} connect audio video onDisconnected={onDisconnected} options={{ adaptiveStream: { pixelDensity: 'screen' } }}>
        <Stage lib={lk} onHangup={onHangup} name={name} avatarPath={avatarPath} seed={seed} myName={myName} chat={chat} onAddMinutes={onAddMinutes} ring={ring} autoClose={autoClose}>
          {children}
        </Stage>
      </lk.LiveKitRoom>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  waitCard: { borderRadius: 20, padding: 12, gap: 2, maxWidth: 260 },
  waitTitle: { fontFamily: fonts.semibold, fontSize: 15 },
  waitSub: { fontFamily: fonts.medium, fontSize: 13 },
});
