import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { useAuth } from '@/lib/auth';
import { callsSupported, cancelCall, loadLiveCall, type CallRow } from '@/lib/calls';
import { fonts, useTheme } from '@/theme';

// All'apertura dell'app, se hai una chiamata in corso, ti ci porta una sola volta.
let openedOnce = false;

/** Barra «Chiamata in corso · Rientra»: se chiudi l'app o esci dalla chiamata per sbaglio, da qui ci torni. */
export function ActiveCallBar() {
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const me = session?.user.id ?? null;
  const pathname = usePathname();
  const [call, setCall] = useState<CallRow | null>(null);
  const pathRef = useRef(pathname);
  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (!me || !callsSupported) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // 4 s se una chiamata è in corso (la barra deve restare precisa), 15 s a vuoto; con l'app in secondo piano non si controlla
    const check = async () => {
      if (AppState.currentState !== 'active') return schedule(15000);
      const found = await loadLiveCall(me);
      if (!alive) return;
      // la chiamata che sta squillando a te venditore la gestisce l'avviso in arrivo
      const mine = found && (found.status === 'active' || found.client_id === me) ? found : null;
      setCall(mine);
      if (mine && mine.status === 'active' && !openedOnce) {
        openedOnce = true;
        // se la chiamata è già aperta (anche appena risposta) non se ne apre una seconda: due schermate = stessa identità due volte nella stanza
        if (!pathRef.current.startsWith('/call/')) router.push({ pathname: '/call/[id]', params: { id: mine.id } });
      }
      schedule(mine ? 4000 : 15000);
    };
    const schedule = (ms: number) => {
      if (alive) timer = setTimeout(() => void check(), ms);
    };
    void check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      clearTimeout(timer);
      void check();
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      sub.remove();
    };
  }, [me]);

  if (!call || pathname.startsWith('/call/') || pathname.startsWith('/call-start')) return null;
  // pagamento rimasto a metà: si può riprendere (stessa chiamata) o annullare
  if (call.status === 'awaiting_payment') {
    return (
      <View style={[styles.wrap, { top: insets.top + 6 }]} pointerEvents="box-none">
        <View style={[styles.bar, { backgroundColor: theme.accent }]}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/call-start', params: { serviceId: call.service_id ?? '', resume: call.id } })}
            style={styles.payMain}>
            <View style={[styles.dot, { backgroundColor: theme.ink }]} />
            <Text style={[styles.text, { color: theme.ink }]}>{t('calls.liveBarPay')}</Text>
            <Text style={[styles.action, { color: theme.ink }]}>{t('calls.resumePay')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('calls.cancelPay')}
            onPress={() => {
              setCall(null);
              void cancelCall(call.id);
            }}
            style={[styles.cancel, { backgroundColor: theme.ink }]}>
            <Text style={[styles.cancelText, { color: theme.accent }]}>{t('calls.cancelPay')}</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.wrap, { top: insets.top + 6 }]} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: '/call/[id]', params: { id: call.id } })}
        style={[styles.bar, { backgroundColor: theme.accent }]}
      >
        <View style={[styles.dot, { backgroundColor: theme.ink }]} />
        <Text style={[styles.text, { color: theme.ink }]}>{t(call.status === 'active' ? 'calls.liveBar' : 'calls.liveBarRinging')}</Text>
        <Text style={[styles.action, { color: theme.ink }]}>{t('calls.rejoin')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, right: 12, zIndex: 90 },
  bar: { height: 44, borderRadius: 22, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { flex: 1, fontFamily: fonts.semibold, fontSize: 14 },
  action: { fontFamily: fonts.semibold, fontSize: 14 },
  payMain: { flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  cancel: { height: 32, paddingHorizontal: 12, borderRadius: 16, justifyContent: 'center', marginRight: -8 },
  cancelText: { fontFamily: fonts.semibold, fontSize: 13 },
});
