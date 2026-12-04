import { StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { SheetModal } from '@/components/SheetModal';
import { rememberPendingPath } from '@/lib/pending-link';
import { fonts, radius, useTheme } from '@/theme';

export type GuestAction = 'book' | 'write' | 'follow' | 'other';

const TITLE: Record<GuestAction, string> = {
  book: 'publicProfile.guest.titleBook',
  write: 'publicProfile.guest.titleWrite',
  follow: 'publicProfile.guest.titleFollow',
  other: 'publicProfile.guest.titleOther',
};

/**
 * Foglio «Entra su Timeet» per chi guarda un profilo senza essere entrato: crea un account o accedi,
 * poi si torna alla pagina da cui si è partiti (`returnPath`).
 */
export function GuestSheet({ action, name, returnPath, onClose }: { action: GuestAction | null; name: string; returnPath: string; onClose: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const first = name.split(' ')[0] || name;
  const go = (to: '/register' | '/login') => {
    rememberPendingPath(returnPath);
    onClose();
    router.push(to);
  };
  return (
    <SheetModal visible={!!action} onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel={t('common.close')} />
      <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
        <View style={[styles.grab, { backgroundColor: theme.fill }]} />
        <View style={styles.head}>
          <View style={styles.headText}>
            <Text style={[styles.h, { color: theme.text }]}>{t(TITLE[action ?? 'other'], { name: first })}</Text>
            <Text style={[styles.sub, { color: theme.muted }]}>{t('publicProfile.guest.body')}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} style={[styles.x, { backgroundColor: theme.bg }]}>
            <Ionicons name="close" size={20} color={theme.ink} />
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" onPress={() => go('/register')} style={[styles.go, { backgroundColor: theme.accent }]}>
          <Text style={[styles.goText, { color: theme.onAccent }]}>{t('publicProfile.guest.create')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => go('/login')} style={styles.login}>
          <Text style={[styles.loginText, { color: theme.muted }]}>
            {t('publicProfile.guest.haveAccount')} <Text style={{ color: theme.text, fontFamily: fonts.semibold }}>{t('publicProfile.guest.signIn')}</Text>
          </Text>
        </Pressable>
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1 },
  sheet: { margin: 8, borderRadius: radius.sheet, paddingTop: 12, paddingHorizontal: 20, paddingBottom: 16, gap: 16 },
  grab: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  headText: { flex: 1, gap: 4 },
  h: { fontFamily: fonts.semibold, fontSize: 26, lineHeight: 30, letterSpacing: -0.8 },
  sub: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21 },
  x: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  go: { height: 56, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  goText: { fontFamily: fonts.semibold, fontSize: 16 },
  login: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  loginText: { fontFamily: fonts.regular, fontSize: 15 },
});
