import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { ErrorText, LoadingView, Screen } from '@/components/ui';
import { loadSellerOffer, OFFER_MAX, saveSellerOffer } from '@/lib/seller-offer';
import { fonts, radius, type Theme, useTheme } from '@/theme';

/** «Inizia a vendere»: cosa offri e a chi, e cosa ne facciamo. Poi i dati fiscali e Stripe. */
export function SellStart({ userId }: { userId: string | null }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [offer, setOffer] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void loadSellerOffer(userId).then((r) => {
      if (!alive) return;
      setOffer(r.offer);
      if (r.errorKey) setErrorKey(r.errorKey);
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  if (offer === null || !userId) return <LoadingView />;

  const close = () => (router.canGoBack() ? router.back() : router.replace('/seller'));

  const start = async () => {
    setBusy(true);
    const failure = await saveSellerOffer(userId, offer);
    setBusy(false);
    if (failure) return setErrorKey(failure);
    router.replace('/fiscal-profile');
  };

  const footer = (
    <View style={{ gap: 8 }}>
      {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
      <Text style={[styles.next, { color: theme.muted }]}>{t('sellStart.next')}</Text>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void start()}
        style={[styles.cta, { backgroundColor: theme.accent, opacity: busy ? 0.6 : 1 }]}
      >
        <Text style={[styles.ctaText, { color: theme.onAccent }]}>{t('sellStart.cta')}</Text>
      </Pressable>
    </View>
  );

  return (
    <Screen footer={footer}>
      <View style={styles.stack}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={close} style={[styles.round44, { backgroundColor: theme.surface }]}>
          <Ionicons name="close" size={22} color={theme.ink} />
        </Pressable>

        <View style={styles.head}>
          <Text style={[styles.eyebrow, { color: theme.muted }]}>{t('sellStart.eyebrow')}</Text>
          <Text style={[styles.h1, { color: theme.text }]}>{t('sellStart.title')}</Text>
          <Text style={[styles.sub, { color: theme.muted }]}>{t('sellStart.sub')}</Text>
        </View>

        <View>
          <TextInput
            value={offer}
            onChangeText={(v) => {
              setOffer(v);
              setErrorKey(null);
            }}
            multiline
            maxLength={OFFER_MAX}
            placeholder={t('sellStart.placeholder')}
            placeholderTextColor={theme.muted}
            textAlignVertical="top"
            accessibilityLabel={t('sellStart.title')}
            style={[styles.area, { backgroundColor: theme.surface, color: theme.text }]}
          />
          <Text style={[styles.count, { color: theme.muted }]}>{`${offer.trim().length} / ${OFFER_MAX}`}</Text>
        </View>

        <View style={[styles.card, { backgroundColor: theme.surface }]}>
          <Text style={[styles.label, { color: theme.muted }]}>{t('sellStart.usesTitle')}</Text>
          <Use theme={theme} icon="person-circle-outline" text={t('sellStart.useBio')} soon={t('sellStart.soon')} />
          <Use theme={theme} icon="briefcase-outline" text={t('sellStart.useServices')} soon={t('sellStart.soon')} />
          <Use theme={theme} icon="card-outline" text={t('sellStart.useStripe')} />
        </View>
      </View>
    </Screen>
  );
}

function Use({ theme, icon, text, soon }: { theme: Theme; icon: keyof typeof Ionicons.glyphMap; text: string; soon?: string }) {
  return (
    <View style={styles.use}>
      <Ionicons name={icon} size={20} color={theme.ink} />
      <Text style={[styles.useText, { color: theme.text }]}>{text}</Text>
      {soon ? (
        <View style={[styles.soon, { backgroundColor: theme.fill }]}>
          <Text style={[styles.soonText, { color: theme.muted }]}>{soon}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 16 },
  round44: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  head: { gap: 8 },
  eyebrow: { fontFamily: fonts.medium, fontSize: 14 },
  h1: { fontFamily: fonts.semibold, fontSize: 32, letterSpacing: -1.4, lineHeight: 34 },
  sub: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 21 },
  area: { fontFamily: fonts.medium, fontSize: 16, lineHeight: 23, minHeight: 168, borderRadius: radius.field, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 },
  count: { fontFamily: fonts.medium, fontSize: 12, textAlign: 'right', marginTop: 6, marginHorizontal: 8, fontVariant: ['tabular-nums'] },
  card: { borderRadius: radius.card, padding: 16, gap: 12 },
  label: { fontFamily: fonts.medium, fontSize: 13 },
  use: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  useText: { flex: 1, fontFamily: fonts.medium, fontSize: 15, lineHeight: 20 },
  soon: { borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  soonText: { fontFamily: fonts.medium, fontSize: 12 },
  next: { fontFamily: fonts.medium, fontSize: 13, textAlign: 'center' },
  cta: { height: 60, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  ctaText: { fontFamily: fonts.semibold, fontSize: 17 },
});
