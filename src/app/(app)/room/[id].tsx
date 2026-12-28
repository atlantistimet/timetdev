import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { CallChat } from '@/components/CallChat';
import { CallRoom } from '@/components/CallRoom';
import { Button, ErrorText, LoadingView } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { bookingRoomToken, loadSession } from '@/lib/sessions';
import { useTheme } from '@/theme';

/** Stanza video di una sessione online prenotata: ci entrano cliente e venditore, nella finestra decisa dal server. */
export default function BookingRoomScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const me = session?.user.id ?? '';
  const [room, setRoom] = useState<{ url: string; token: string } | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [other, setOther] = useState<{ name: string; avatar: string | null; id: string } | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    void loadSession(id).then((s) => {
      if (!alive || !s) return;
      const p = s.client_id === me ? { id: s.seller_id, ...s.seller } : { id: s.client_id, ...s.client };
      setOther({ name: p.full_name ?? '', avatar: p.avatar_path, id: p.id });
    });
    return () => {
      alive = false;
    };
  }, [id, me]);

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

  const leave = useCallback(() => (router.canGoBack() ? router.back() : router.replace('/bookings')), []);
  // linea caduta: ci si ricollega con un nuovo token (reason 2 = stessa identità aperta altrove, non si riprova)
  const reconnect = (reason?: number) => {
    if (reason === 2) return;
    setRoom(null);
    setTimeout(() => setTries((n) => n + 1), 1500);
  };

  return (
    <View style={[styles.fill, { backgroundColor: theme.ink }]}>
      {room ? (
        <CallRoom serverUrl={room.url} token={room.token} onDisconnected={reconnect} onHangup={leave} name={other?.name} avatarPath={other?.avatar} seed={other?.id} chat={other && me ? <CallChat me={me} otherId={other.id} /> : undefined} />
      ) : errorKey ? (
        <View style={styles.err}>
          <ErrorText>{t(errorKey)}</ErrorText>
          <Button title={t('common.back')} variant="ghost" onPress={leave} />
        </View>
      ) : (
        <LoadingView />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  err: { flex: 1, justifyContent: 'center', padding: 24, gap: 12 },
});
