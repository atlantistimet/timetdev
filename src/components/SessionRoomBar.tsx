import { useEffect, useState, type ReactNode } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, usePathname } from 'expo-router';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { useAuth } from '@/lib/auth';
import { loadRoomOpen, type OpenSession } from '@/lib/sessions';
import { fonts, useTheme } from '@/theme';

/**
 * Fascia lime ancorata in alto, da 10 minuti prima dell'inizio di una sessione online (15 per quelle di persona) fino alla fine: porta nella stanza video o, di persona, alla schermata con il QR del check-in.
 * Sta nel flusso (spinge il contenuto verso il basso, non lo copre): sotto, le schermate vedono l'area sicura in alto già occupata dalla fascia.
 */
export function SessionRoomShell({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const me = session?.user.id ?? null;
  const pathname = usePathname();
  const [open, setOpen] = useState<OpenSession | null>(null);
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    if (!me) return;
    let alive = true;
    const check = async () => {
      if (AppState.currentState !== 'active') return;
      const found = await loadRoomOpen(me);
      if (alive) {
        setOpen(found);
        setNowMs(Date.now());
      }
    };
    void check();
    const timer = setInterval(() => void check(), 30_000);
    const sub = AppState.addEventListener('change', (state) => state === 'active' && void check());
    return () => {
      alive = false;
      clearInterval(timer);
      sub.remove();
    };
  }, [me]);

  // nella stanza e nella chiamata la fascia non serve (e lo schermo è tutto del video)
  // di persona la fascia sparisce anche sulla schermata della sessione stessa: c'è già tutto lì
  const inPerson = !!open && open.place !== 'online';
  const shown = !!open && !pathname.startsWith('/room/') && !pathname.startsWith('/call/') && !(inPerson && pathname === `/session/${open.id}`);
  const started = !!open && nowMs >= new Date(open.starts_at).getTime();
  const time = open ? new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }).format(new Date(open.starts_at)) : '';

  return (
    <View style={styles.fill}>
      {shown && open ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(inPerson ? { pathname: '/session/[id]', params: { id: open.id } } : { pathname: '/room/[id]', params: { id: open.id } })}
          style={[styles.bar, { backgroundColor: theme.accent, paddingTop: insets.top + 4 }]}>
          <View style={[styles.icon, { backgroundColor: theme.ink }]}>
            <Ionicons name={inPerson ? 'qr-code' : 'videocam'} size={18} color={theme.accent} />
          </View>
          <View style={styles.texts}>
            <Text style={[styles.title, { color: theme.ink }]} numberOfLines={1}>{open.title}</Text>
            <Text style={[styles.sub, { color: theme.ink }]} numberOfLines={1}>
              {t(started ? 'session.banner.started' : 'session.banner.starts', { name: open.other, time })}
            </Text>
          </View>
          <View style={[styles.cta, { backgroundColor: theme.ink }]}>
            <Text style={[styles.ctaText, { color: theme.accent }]}>{t(!inPerson ? 'session.banner.join' : open.role === 'scan' ? 'session.banner.scan' : 'session.banner.show')}</Text>
          </View>
        </Pressable>
      ) : null}
      <View style={styles.fill}>
        <SafeAreaInsetsContext.Provider value={shown ? { ...insets, top: 0 } : insets}>{children}</SafeAreaInsetsContext.Provider>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingBottom: 12, borderBottomLeftRadius: 22, borderBottomRightRadius: 22, zIndex: 5 },
  icon: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  texts: { flex: 1, minWidth: 0 },
  title: { fontFamily: fonts.semibold, fontSize: 14 },
  sub: { fontFamily: fonts.regular, fontSize: 12, opacity: 0.7, marginTop: 1 },
  cta: { height: 34, paddingHorizontal: 16, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  ctaText: { fontFamily: fonts.semibold, fontSize: 13 },
});
