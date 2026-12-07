import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/Pressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { ProfileTap } from '@/components/ProfileTap';
import { PaymentForm } from '@/components/PaymentForm';
import { BusinessRow, useBusiness } from '@/components/BusinessRow';
import { Button, ErrorText, LoadingView, Screen, SectionLabel, Spacer, Title } from '@/components/ui';
import { Group, GroupRow } from '@/components/settings';
import { fonts, useTheme } from '@/theme';
import { formatEuro } from '@/lib/booking';
import {
  CALL_BLOCK_MIN, CALL_MAX_MIN, CALL_MIN_BILLED_MIN, callsSupported, clientCallTotal, confirmHold, loadCallService, resumeCall, startCall, type CallService, type StartedCall,
} from '@/lib/calls';
import { loadProfileById, type PublicProfile } from '@/lib/public-profile';

type Loaded = { service: CallService; seller: PublicProfile | null } | 'missing';

/** Il cliente vede come funziona, conferma la carta (blocco del primo quarto d'ora) e la chiamata parte. */
export default function CallStartScreen() {
  const { t, i18n } = useTranslation();
  const { serviceId, resume } = useLocalSearchParams<{ serviceId: string; resume?: string }>();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [started, setStarted] = useState<StartedCall | null>(null);
  const [busy, setBusy] = useState(false);
  const theme = useTheme();
  const [minutes, setMinutes] = useState(CALL_BLOCK_MIN);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const business = useBusiness(loaded && loaded !== 'missing' ? loaded.service.seller_id : null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const service = serviceId ? await loadCallService(serviceId) : null;
      const seller = service ? await loadProfileById(service.seller_id) : null;
      if (alive) setLoaded(service && service.active ? { service, seller } : 'missing');
    })();
    return () => {
      alive = false;
    };
  }, [serviceId]);

  // pagamento rimasto a metà: si riprende la stessa chiamata (barra «Pagamento da completare»)
  useEffect(() => {
    if (!resume) return;
    let alive = true;
    (async () => {
      const r = await resumeCall(resume);
      if (!alive) return;
      if (!r.data) return setErrorKey(r.errorKey);
      if (r.data.minutes) setMinutes(r.data.minutes);
      if (r.data.authorized) {
        // la carta era già bloccata: resta solo da far partire la chiamata
        const c = await confirmHold(r.data.call_id);
        if (alive && c.data) router.replace({ pathname: '/call/[id]', params: { id: r.data.call_id } });
        else if (alive) setErrorKey(c.errorKey);
      } else setStarted(r.data);
    })();
    return () => {
      alive = false;
    };
  }, [resume]);

  if (!loaded) return <LoadingView />;
  if (loaded === 'missing') {
    return (
      <Screen>
        <Title>{t('calls.errors.service_not_found')}</Title>
        <Spacer />
        <Button title={t('common.back')} variant="ghost" onPress={() => router.replace('/services')} />
      </Screen>
    );
  }
  const { service, seller } = loaded;
  const fmt = (cents: number) => formatEuro(cents, i18n.language);

  const begin = async () => {
    setBusy(true);
    setErrorKey(null);
    const result = await startCall(service.id, minutes, business.asBusiness);
    setBusy(false);
    if (result.data) setStarted(result.data);
    else setErrorKey(result.errorKey);
  };

  const paid = async () => {
    if (!started) return;
    setBusy(true);
    const result = await confirmHold(started.call_id);
    setBusy(false);
    if (result.data) router.replace({ pathname: '/call/[id]', params: { id: started.call_id } });
    else {
      setStarted(null);
      setErrorKey(result.errorKey);
    }
  };

  const total = clientCallTotal(service.rate_cents_per_min, minutes);
  const steps = Array.from({ length: CALL_MAX_MIN / 5 }, (_, i) => (i + 1) * 5);
  return (
    <Screen bare>
      <View style={styles.wrap}>
        <View style={styles.top}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/services'))} style={[styles.round, { backgroundColor: theme.surface }]}>
            <Ionicons name="chevron-back" size={22} color={theme.text} />
          </Pressable>
          <ProfileTap userId={service.seller_id} handle={seller?.handle} style={[styles.who, { backgroundColor: theme.surface }]}>
            <Text style={[styles.whoText, { color: theme.text }]}>{(seller?.full_name ?? '').split(' ')[0]}</Text>
            <Avatar name={seller?.full_name ?? '?'} seed={service.seller_id} size={34} path={seller?.avatar_path} />
          </ProfileTap>
        </View>
        <View style={styles.head}>
          <Text style={[styles.title, { color: theme.text }]}>{t('calls.buyTitle')}</Text>
          <Text style={[styles.sub, { color: theme.muted }]}>{t('calls.buySubtitle')}</Text>
        </View>
        <View style={styles.section}>
          <SectionLabel>{t('calls.buyDuration')}</SectionLabel>
          <View style={[styles.panel, { backgroundColor: theme.surface }]}>
            <View style={styles.bigRow}>
              <View style={styles.minRow}>
                <Text style={[styles.minBig, { color: theme.text }]}>{minutes}</Text>
                <Text style={[styles.minUnit, { color: theme.muted }]}>min</Text>
              </View>
              <Text style={[styles.equals, { color: theme.muted }]}>=</Text>
              <View style={[styles.price, { backgroundColor: theme.accent }]}>
                <Text style={[styles.priceText, { color: theme.onAccent }]}>{fmt(total)}</Text>
              </View>
            </View>
            {started ? null : (
              <>
                <View style={styles.ruler}>
                  {steps.map((m) => (
                    <Pressable key={m} accessibilityRole="button" accessibilityLabel={`${m} min`} onPress={() => setMinutes(m)} style={styles.tickHit}>
                      <View style={[styles.tick, { height: m % 15 === 0 ? 32 : 14, width: m === minutes ? 5 : 2, backgroundColor: m <= minutes ? theme.ink : theme.fill }]} />
                    </Pressable>
                  ))}
                </View>
                <View style={styles.chips}>
                  {[5, 10, 15, 30, 60].map((m) => (
                    <Pressable key={m} accessibilityRole="button" onPress={() => setMinutes(m)} style={[styles.chip, { backgroundColor: m === minutes ? theme.ink : theme.bg }]}>
                      <Text style={[styles.chipText, { color: m === minutes ? '#FFFFFF' : theme.text }]}>{`${m}'`}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}
          </View>
        </View>
        <View style={styles.section}>
          <SectionLabel>{t('calls.buySummary')}</SectionLabel>
          <Group>
            <GroupRow icon="cash-outline" label={t('calls.buyRate')} value={t('calls.rateShort', { price: fmt(service.rate_cents_per_min) })} />
            <GroupRow icon="card-outline" label={t('calls.buyHeld')} value={fmt(total)} />
            <GroupRow icon="time-outline" label={t('calls.buyLimits')} value={t('calls.buyLimitsValue', { min: CALL_MIN_BILLED_MIN, max: CALL_MAX_MIN })} />
          </Group>
          <Text style={[styles.note, { color: theme.muted }]}>{t('calls.buyNote')}</Text>
        </View>
        {started ? null : <BusinessRow business={business} note={business.withholding ? t('business.callNote') : null} />}
        {!callsSupported ? <ErrorText>{t('calls.nativeNotReady')}</ErrorText> : null}
        {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
        {started ? (
          busy ? (
            <LoadingView />
          ) : (
            <View style={[styles.panel, { backgroundColor: theme.surface, padding: 12 }]}>
              <PaymentForm clientSecret={started.client_secret} stripeAccount={started.stripe_account} onPaid={() => void paid()} />
            </View>
          )
        ) : (
          <Pressable accessibilityRole="button" disabled={busy || business.incomplete} onPress={() => void begin()} style={[styles.cta, { backgroundColor: theme.ink, opacity: busy || business.incomplete ? 0.5 : 1 }]}>
            <Text style={styles.ctaText}>{t('calls.buyStart', { amount: fmt(total) })}</Text>
          </Pressable>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, paddingTop: 12, gap: 24, maxWidth: 440, width: '100%', alignSelf: 'center' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  who: { height: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 14, paddingRight: 6, borderRadius: 22 },
  whoText: { fontFamily: fonts.medium, fontSize: 15 },
  head: { gap: 6, marginTop: 6 },
  title: { fontFamily: fonts.semibold, fontSize: 32, lineHeight: 34, letterSpacing: -1.2 },
  sub: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  section: { gap: 8 },
  note: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, marginLeft: 6 },
  panel: { borderRadius: 22, padding: 16, gap: 14 },
  bigRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  minRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  minBig: { fontFamily: fonts.semibold, fontSize: 64, lineHeight: 64, letterSpacing: -4 },
  minUnit: { fontFamily: fonts.medium, fontSize: 18 },
  equals: { fontFamily: fonts.medium, fontSize: 30 },
  price: { height: 48, paddingHorizontal: 16, borderRadius: 24, justifyContent: 'center' },
  priceText: { fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -1 },
  ruler: { height: 40, flexDirection: 'row', alignItems: 'flex-end' },
  tickHit: { flex: 1, height: 40, alignItems: 'center', justifyContent: 'flex-end' },
  tick: { borderRadius: 3 },
  chips: { flexDirection: 'row', gap: 6 },
  chip: { flex: 1, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontFamily: fonts.semibold, fontSize: 14 },
  cta: { height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center' },
  ctaText: { color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 16 },
});
