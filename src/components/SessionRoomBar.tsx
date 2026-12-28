import { useEffect, useState } from 'react';
import { AppState, StyleSheet, Text } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { useAuth } from '@/lib/auth';
import { loadRoomOpen } from '@/lib/sessions';
import { fonts, useTheme } from '@/theme';

/** Barra «La tua sessione online sta per iniziare · Entra»: compare su ogni schermata da 10 minuti prima dell'inizio e porta nella stanza video. */
export function SessionRoomBar() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const me = session?.user.id ?? null;
  const pathname = usePathname();
  const [open, setOpen] = useState<{ id: string; title: string; starts_at: string } | null>(null);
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

  if (!open || pathname.startsWith('/room/') || pathname.startsWith('/call/')) return null;
  const started = nowMs >= new Date(open.starts_at).getTime();
  const time = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }).format(new Date(open.starts_at));
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/room/[id]', params: { id: open.id } })}
      style={[styles.bar, { top: insets.top + 6, backgroundColor: theme.accent }]}>
      <Text style={[styles.text, { color: theme.ink }]} numberOfLines={1}>
        {`${started ? t('session.banner.live') : t('session.banner.soon')} · ${open.title} · ${time}`}
      </Text>
      <Text style={[styles.action, { color: theme.ink }]}>{t('session.banner.join')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 12, right: 12, zIndex: 90, height: 44, borderRadius: 22, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  text: { flex: 1, fontFamily: fonts.semibold, fontSize: 14 },
  action: { fontFamily: fonts.semibold, fontSize: 14 },
});
