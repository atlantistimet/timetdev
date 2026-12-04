import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { ErrorText, Screen } from '@/components/ui';
import { getLegalDoc, LEGAL_EFFECTIVE, LEGAL_VERSION } from '@/content/legal';
import { useAuth } from '@/lib/auth';
import { useLegalLang } from '@/lib/legal-text';
import { fonts, radius, type, useTheme } from '@/theme';

const docs = [
  { key: 'terms', icon: 'document-text-outline' },
  { key: 'community', icon: 'people-outline' },
  { key: 'privacy', icon: 'shield-checkmark-outline' },
] as const;

/** Compare quando i termini cambiano (o a chi non li ha mai accettati): un elenco dei tre documenti, la spunta e si entra. */
export default function TermsUpdate() {
  const { t } = useTranslation();
  const theme = useTheme();
  const lang = useLegalLang();
  const { acceptTerms, signOut } = useAuth();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const accept = async () => {
    if (!checked || busy) return;
    setBusy(true);
    setErrorKey(await acceptTerms());
    setBusy(false);
  };

  return (
    <Screen>
      <View style={[styles.tag, { backgroundColor: theme.accent }]}>
        <Ionicons name="document-text-outline" size={14} color={theme.onAccent} />
        <Text style={[styles.tagText, { color: theme.onAccent }]}>
          {t('terms.versionTag', { v: LEGAL_VERSION, date: LEGAL_EFFECTIVE[lang] })}
        </Text>
      </View>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t('terms.updateTitle')}</Text>
      <Text style={[styles.lead, { color: theme.muted }]}>{t('terms.updateLead')}</Text>

      <View style={[styles.list, { backgroundColor: theme.surface }]}>
        {docs.map(({ key, icon }, i) => {
          const doc = getLegalDoc(key);
          if (!doc) return null;
          return (
            <Pressable
              key={key}
              accessibilityRole="link"
              accessibilityHint={t('terms.readFull')}
              onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: key } })}
              style={styles.row}>
              <View style={[styles.icon, { backgroundColor: theme.bg }]}>
                <Ionicons name={icon} size={20} color={theme.text} />
              </View>
              <View style={[styles.rowBody, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.line }]}>
                <View style={styles.rowText}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>{doc.title[lang]}</Text>
                  <Text style={[styles.rowSub, { color: theme.muted }]}>{(doc.short ?? doc.summary)[lang]}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.muted} />
              </View>
            </Pressable>
          );
        })}
      </View>

      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        onPress={() => setChecked(!checked)}
        style={styles.check}>
        <View
          style={[
            styles.tick,
            checked ? { backgroundColor: theme.accent, borderColor: theme.accent } : { borderColor: theme.text },
          ]}>
          {checked ? <Ionicons name="checkmark" size={16} color={theme.onAccent} /> : null}
        </View>
        <Text style={[styles.checkText, { color: theme.text }]}>{t('terms.checkLabel')}</Text>
      </Pressable>

      {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !checked || busy }}
        onPress={accept}
        style={[styles.accept, { backgroundColor: theme.accent, opacity: checked ? 1 : 0.4 }]}>
        <Text style={[styles.acceptText, { color: theme.onAccent }]}>{busy ? t('common.loading') : t('terms.accept')}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => void signOut()} style={styles.leave}>
        <Text style={[styles.leaveText, { color: theme.muted }]}>{t('terms.leave')}</Text>
      </Pressable>
    </Screen>
  );
}

// Ritmo verticale su multipli di 8: etichetta 16 titolo 8 sottotitolo 24 elenco 24 spunta 16 pulsante.
const styles = StyleSheet.create({
  tag: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 6 },
  tagText: { fontFamily: fonts.semibold, fontSize: 13 },
  title: { ...type.title, marginTop: 16 },
  lead: { ...type.body, marginTop: 8 },
  list: { borderRadius: radius.tile, marginTop: 24, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingLeft: 16 },
  icon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  rowBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 16, paddingRight: 16 },
  rowText: { flex: 1, gap: 4 },
  rowTitle: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 20 },
  rowSub: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 19 },
  // la casella sta in colonna con le icone (centro a 36 px dal bordo dell'elenco) e il testo con i titoli (a 68 px)
  check: { flexDirection: 'row', alignItems: 'center', gap: 20, marginTop: 24, paddingLeft: 24, paddingRight: 16, minHeight: 44 },
  tick: { width: 24, height: 24, borderRadius: 8, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  checkText: { flex: 1, fontFamily: fonts.medium, fontSize: 14, lineHeight: 19 },
  accept: { height: 56, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  acceptText: { fontFamily: fonts.semibold, fontSize: 17 },
  leave: { paddingVertical: 14, alignItems: 'center', marginTop: 4 },
  leaveText: { fontFamily: fonts.semibold, fontSize: 15 },
});
