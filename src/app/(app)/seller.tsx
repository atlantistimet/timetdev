import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/Pressable';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { ProfileTap } from '@/components/ProfileTap';
import { Button, ErrorText, LoadingView, Screen } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { cleanTitle, formatEuro, listMyBookings, type MyBooking } from '@/lib/booking';
import { loadSellerStats, setAvailableNow } from '@/lib/explore';
import { isFiscalComplete } from '@/lib/fiscal';
import { isLate, isOpen, listSellerDocs, openDocSupport, type FiscalDoc } from '@/lib/fiscal-docs';
import { loadSellerAccount, openStripeOnboarding, requestOnboardingUrl, sellerState, type SellerAccount } from '@/lib/seller';
import { supabase } from '@/lib/supabase';
import { loadMyPrivate } from '@/lib/my-private';
import { fonts, useTheme } from '@/theme';

type MenuItem = { key: string; icon: keyof typeof Ionicons.glyphMap; labelKey: string; href: string };
/** Il menu dell'Area venditore, in tre blocchi: chi sei, cosa offri, i soldi e le carte. */
const MENU: MenuItem[][] = [
  [
    { key: 'profile', icon: 'person-outline', labelKey: 'sellerProfile.title', href: '/seller-profile' },
    { key: 'fiscal', icon: 'document-text-outline', labelKey: 'fiscal.menu', href: '/fiscal-profile' },
  ],
  [
    { key: 'services', icon: 'briefcase-outline', labelKey: 'myServices.hub', href: '/my-services' },
    { key: 'places', icon: 'location-outline', labelKey: 'places.title', href: '/places' },
    { key: 'avail', icon: 'calendar-outline', labelKey: 'availability.link', href: '/availability' },
    { key: 'policy', icon: 'shield-checkmark-outline', labelKey: 'policy.title', href: '/policies' },
  ],
  [
    { key: 'earnings', icon: 'wallet-outline', labelKey: 'earnings.menu', href: '/transactions' },
    { key: 'docs', icon: 'folder-open-outline', labelKey: 'fiscalDocs.title', href: '/documents' },
  ],
];

const minutesOf = (b: MyBooking) => Math.max(0, Math.round((new Date(b.ends_at).getTime() - new Date(b.starts_at).getTime()) / 60000));

export default function SellerScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [account, setAccount] = useState<{ account: SellerAccount | null; errorKey: string | null } | null>(null);
  const [fiscalOk, setFiscalOk] = useState(false);
  const [hasOffer, setHasOffer] = useState(false);
  const [bookings, setBookings] = useState<MyBooking[]>([]);
  const [rating, setRating] = useState<{ avg: number | null; count: number }>({ avg: null, count: 0 });
  const [until, setUntil] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [choice, setChoice] = useState<1 | 2 | 4 | 'today'>(2);
  const [availErrorKey, setAvailErrorKey] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startErrorKey, setStartErrorKey] = useState<string | null>(null);
  const [openDocs, setOpenDocs] = useState<FiscalDoc[]>([]);
  const [blocked, setBlocked] = useState(false);

  const fetchAll = useCallback(async () => {
    const [acc, list, stats, prof, mine, fiscal, docs] = await Promise.all([
      loadSellerAccount(userId ?? ''),
      listMyBookings(),
      loadSellerStats([userId ?? '']),
      supabase.from('profiles').select('available_until').eq('id', userId ?? '').maybeSingle(),
      loadMyPrivate(),
      isFiscalComplete(userId ?? ''),
      listSellerDocs(),
    ]);
    return { acc, list, stats, prof, mine, fiscal, docs };
  }, [userId]);
  type Loaded = Awaited<ReturnType<typeof fetchAll>>;

  const apply = useCallback(
    (r: Loaded) => {
      if (!userId) return;
      setAccount(r.acc);
      setFiscalOk(r.fiscal);
      setHasOffer(!!r.mine.data?.seller_offer);
      setBlocked(!!r.mine.data?.selling_blocked_at);
      setOpenDocs(r.docs.docs.filter(isOpen).sort((a, b) => a.due_at.localeCompare(b.due_at)));
      setBookings(r.list.bookings.filter((b) => b.seller_id === userId));
      setRating({ avg: r.stats[userId]?.rating_avg ?? null, count: r.stats[userId]?.reviews_count ?? 0 });
      setUntil((r.prof.data as { available_until: string | null } | null)?.available_until ?? null);
      setNowMs(Date.now());
    },
    [userId],
  );

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    (async () => {
      const r = await fetchAll();
      if (alive) apply(r);
    })();
    return () => {
      alive = false;
    };
  }, [userId, fetchAll, apply]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const start = useCallback(async () => {
    setStarting(true);
    setStartErrorKey(null);
    // prima «Cosa offri e a chi?» e i dati fiscali (anche con un account Stripe creato in passato e mai completato),
    // poi Stripe con i dati già compilati
    if (!fiscalOk) {
      setStarting(false);
      router.push(hasOffer ? '/fiscal-profile' : '/sell-start');
      return;
    }
    const { url, errorKey } = await requestOnboardingUrl();
    if (url) openStripeOnboarding(url);
    else if (errorKey === 'fiscal.required') router.push('/fiscal-profile');
    else setStartErrorKey(errorKey);
    setStarting(false);
  }, [fiscalOk, hasOffer]);

  const summary = useMemo(() => {
    const d = new Date(nowMs);
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
    const sunday = monday + 7 * 86_400_000;
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const dayEnd = dayStart + 86_400_000;
    const live = bookings.filter((b) => b.status === 'confirmed' || b.status === 'completed');
    const week = live.filter((b) => {
      const s = new Date(b.starts_at).getTime();
      return s >= monday && s < sunday;
    });
    const cents = week.reduce((sum, b) => sum + b.price_cents + b.extra_cents - b.seller_fee_cents, 0);
    const minutes = week.reduce((sum, b) => sum + minutesOf(b), 0);
    const upcoming = bookings
      .filter((b) => b.status === 'confirmed' && new Date(b.ends_at).getTime() > nowMs)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const today = upcoming.filter((b) => new Date(b.starts_at).getTime() < dayEnd && new Date(b.starts_at).getTime() >= dayStart - 86_400_000);
    return { cents, minutes, next: upcoming[0] ?? null, today };
  }, [bookings, nowMs]);

  if (!account || !userId) return <LoadingView />;

  const state = sellerState(account.account);
  const available = !!until && new Date(until).getTime() > nowMs;
  // durata: 1, 2 o 4 ore oppure fino a fine giornata; spegnere azzera
  const setFor = async (c: 1 | 2 | 4 | 'today' | null) => {
    const midnight = new Date();
    midnight.setHours(23, 59, 0, 0);
    const hours = c === null ? null : c === 'today' ? Math.max(0.25, (midnight.getTime() - Date.now()) / 3_600_000) : c;
    const failure = await setAvailableNow(userId, hours);
    setAvailErrorKey(failure);
    if (c) setChoice(c);
    apply(await fetchAll());
  };
  const toggle = () => setFor(available ? null : choice);
  const untilText = until ? new Date(until).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) : '';
  const choices: [1 | 2 | 4 | 'today', string][] = [[1, '1 h'], [2, '2 h'], [4, '4 h'], ['today', t('explore.today')]];

  const countdown = (() => {
    if (!summary.next) return null;
    const diff = new Date(summary.next.starts_at).getTime() - nowMs;
    if (diff <= 0) return null;
    const m = Math.ceil(diff / 60000);
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  })();
  const hours = (summary.minutes / 60).toLocaleString(i18n.language, { maximumFractionDigits: 1 });
  const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });

  return (
    <Screen back>
      <View style={styles.head}>
        <Text style={[styles.title, { color: theme.text }]}>{t('seller.panel.title')}</Text>
        <Pressable accessibilityRole="switch" accessibilityState={{ checked: available }} accessibilityLabel={t('explore.availability')} onPress={() => void toggle()} style={styles.switchWrap}>
          <View style={[styles.track, { backgroundColor: available ? theme.ink : theme.fill, justifyContent: available ? 'flex-end' : 'flex-start' }]}>
            <View style={[styles.knob, { backgroundColor: available ? theme.accent : theme.surface }]} />
          </View>
          <Text style={[styles.switchLabel, { color: theme.text }]}>{available ? t('seller.panel.available') : t('seller.panel.unavailable')}</Text>
        </Pressable>
      </View>

      {available ? (
        <View style={[styles.avail, { backgroundColor: theme.accent }]}>
          <View>
            <Text style={[styles.availTitle, { color: theme.onAccent }]}>{t('explore.availableNow')}</Text>
            <Text style={[styles.availSub, { color: theme.onAccent }]}>{t('explore.activeUntil', { time: untilText })}</Text>
          </View>
          <View style={styles.availRow}>
            {choices.map(([c, label]) => {
              const on = choice === c;
              return (
                <Pressable key={String(c)} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => void setFor(c)} style={[styles.availChip, { backgroundColor: on ? theme.ink : 'rgba(255,255,255,0.65)' }]}>
                  <Text style={[styles.availChipText, { color: on ? '#FFFFFF' : theme.ink }]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          {availErrorKey ? <ErrorText>{t(availErrorKey)}</ErrorText> : null}
        </View>
      ) : null}

      {state !== 'ready' ? (
        <View style={[styles.stripe, { backgroundColor: theme.accent }]}>
          <Text style={[styles.stripeText, { color: theme.onAccent }]}>{t(fiscalOk ? `seller.state.${state}` : 'seller.state.fiscal')}</Text>
          <Button title={t(!fiscalOk ? 'seller.fiscalStart' : state === 'none' ? 'seller.start' : 'seller.continue')} onPress={() => void start()} loading={starting} />
          {startErrorKey ? <ErrorText>{t(startErrorKey)}</ErrorText> : null}
        </View>
      ) : null}
      {account.errorKey ? <ErrorText>{t(account.errorKey)}</ErrorText> : null}

      {blocked ? (
        <View style={[styles.docs, { backgroundColor: theme.ink }]}>
          <View style={styles.docsHead}>
            <Ionicons name="pause-circle" size={22} color={theme.hangup} />
            <Text style={styles.docsTitle}>{t('fiscalDocs.blocked.title')}</Text>
          </View>
          <Text style={[styles.docsSub, { color: theme.inkMuted }]}>{t('fiscalDocs.blocked.body')}</Text>
          <View style={styles.docsBtns}>
            <Pressable accessibilityRole="button" onPress={() => router.push('/documents')} style={[styles.docsBtn, { backgroundColor: theme.accent }]}>
              <Text style={[styles.docsBtnText, { color: theme.onAccent }]}>{t('fiscalDocs.blocked.see')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => openDocSupport()} style={[styles.docsBtn, { backgroundColor: theme.inkSurface2 }]}>
              <Text style={[styles.docsBtnText, { color: '#FFFFFF' }]}>{t('fiscalDocs.blocked.dispute')}</Text>
            </Pressable>
          </View>
        </View>
      ) : openDocs.length > 0 ? (
        <Pressable accessibilityRole="button" onPress={() => router.push('/documents')} style={[styles.docs, styles.docsRow, { backgroundColor: theme.ink }]}>
          <View style={[styles.docsIcon, { backgroundColor: theme.accent }]}>
            <Ionicons name="document-text-outline" size={22} color={theme.onAccent} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.docsTitle}>{t('fiscalDocs.panel.count', { count: openDocs.length })}</Text>
            <Text style={[styles.docsSub, { color: openDocs.some((d) => isLate(d, nowMs)) ? theme.hangup : theme.inkMuted }]}>
              {openDocs.some((d) => isLate(d, nowMs))
                ? t('fiscalDocs.panel.firstLate')
                : t('fiscalDocs.panel.first', { date: new Date(openDocs[0].due_at).toLocaleDateString(i18n.language, { day: 'numeric', month: 'long' }) })}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="#FFFFFF" />
        </Pressable>
      ) : null}

      <View style={[styles.next, { backgroundColor: theme.ink }]}>
        <View style={styles.flex}>
          {summary.next ? (
            <>
              <Text style={[styles.nextLabel, { color: theme.inkMuted }]}>{countdown ? t('seller.panel.nextIn') : t('seller.panel.inProgress')}</Text>
              <Text style={[styles.nextBig, { color: theme.accent }]}>{countdown ?? '●'}</Text>
              <Text style={styles.nextWho} numberOfLines={1}>
                {summary.next.client_name ?? ''} · {cleanTitle(summary.next.service_title)}
              </Text>
            </>
          ) : (
            <>
              <Text style={[styles.nextLabel, { color: theme.inkMuted }]}>{t('seller.panel.nextIn')}</Text>
              <Text style={[styles.nextBig, { color: theme.accent }]}>--:--</Text>
              <Text style={styles.nextWho}>{t('seller.panel.noNext')}</Text>
            </>
          )}
        </View>
        {summary.next ? <ProfileTap userId={summary.next.client_id}><Avatar name={summary.next.client_name ?? ''} seed={summary.next.client_id} size={72} round={26} path={summary.next.client_avatar} /></ProfileTap> : null}
      </View>

      <View style={styles.tiles}>
        <Pressable accessibilityRole="button" onPress={() => router.push('/transactions')} style={[styles.tile, { backgroundColor: theme.accent }]}>
          <Text style={[styles.tileBig, { color: theme.onAccent }]}>{formatEuro(summary.cents, i18n.language).replace(/[,.]00(?=\D|$)/, '')}</Text>
          <Text style={[styles.tileSmall, { color: theme.onAccent }]}>{t('seller.panel.week')}</Text>
        </Pressable>
        <View style={[styles.tile, { backgroundColor: theme.surface }]}>
          <Text style={[styles.tileBig, { color: theme.text }]}>{hours} h</Text>
          <Text style={[styles.tileSmall, { color: theme.muted }]}>{t('seller.panel.sold')}</Text>
        </View>
        <View style={[styles.tile, { backgroundColor: theme.surface }]}>
          <Text style={[styles.tileBig, { color: theme.text }]}>{rating.avg ? rating.avg.toLocaleString(i18n.language, { maximumFractionDigits: 1 }) : '–'}</Text>
          <Text style={[styles.tileSmall, { color: theme.muted }]}>{t('seller.panel.reviews', { count: rating.count })}</Text>
        </View>
      </View>

      <View style={[styles.list, { backgroundColor: theme.surface }]}>
        {summary.today.map((b, i) => (
          <Pressable key={b.id} onPress={() => router.push(`/session/${b.id}`)} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.fill }]}>
            <Text style={[styles.time, { color: theme.text }]}>{timeOf(b.starts_at)}</Text>
            <ProfileTap userId={b.client_id}><Avatar name={b.client_name ?? ''} seed={b.client_id} size={40} round={20} path={b.client_avatar} /></ProfileTap>
            <View style={styles.flex}>
              <Text style={[styles.rowName, { color: theme.text }]} numberOfLines={1}>
                {b.client_name ?? ''}
              </Text>
              <Text style={[styles.rowSub, { color: theme.muted }]} numberOfLines={1}>
                {cleanTitle(b.service_title)} · {minutesOf(b)}{"'"}
              </Text>
            </View>
            <View style={[styles.pill, { backgroundColor: theme.successSoft }]}>
              <Text style={[styles.pillText, { color: theme.success }]}>{t('seller.panel.paid')}</Text>
            </View>
          </Pressable>
        ))}
        <View style={[styles.row, summary.today.length > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.fill }]}>
          <View style={[styles.dashed, { borderColor: theme.muted }]} />
          <Text style={[styles.rowName, styles.flex, { color: theme.muted }]}>{t('seller.panel.free')}</Text>
          <Pressable accessibilityRole="button" onPress={() => router.push('/slot-link-edit')} style={[styles.send, { backgroundColor: theme.accent }]}>
            <Text style={[styles.sendText, { color: theme.onAccent }]}>{t('seller.panel.sendSlot')}</Text>
          </Pressable>
        </View>
      </View>

      {MENU.map((group, g) => (
        <View key={g} style={[styles.list, g > 0 && styles.listGap, { backgroundColor: theme.surface }]}>
          {group.map((m, i) => (
            <Pressable key={m.key} accessibilityRole="button" onPress={() => router.push(m.href as never)} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.fill }]}>
              <View style={[styles.icon, { backgroundColor: theme.bg }]}>
                <Ionicons name={m.icon} size={20} color={theme.text} />
              </View>
              <Text style={[styles.rowName, styles.flex, { color: theme.text }]}>{t(m.labelKey)}</Text>
              <Ionicons name="chevron-forward" size={18} color={theme.muted} />
            </Pressable>
          ))}
        </View>
      ))}

    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontFamily: fonts.semibold, fontSize: 36, letterSpacing: -1.4, lineHeight: 37 },
  switchWrap: { alignItems: 'center', gap: 6 },
  track: { width: 64, height: 38, borderRadius: 999, padding: 4, flexDirection: 'row', alignItems: 'center' },
  knob: { width: 30, height: 30, borderRadius: 999 },
  switchLabel: { fontFamily: fonts.semibold, fontSize: 12 },
  avail: { borderRadius: 28, padding: 14, gap: 12, marginBottom: 10 },
  availTitle: { fontFamily: fonts.semibold, fontSize: 18, letterSpacing: -0.3 },
  availSub: { fontFamily: fonts.medium, fontSize: 14 },
  availRow: { flexDirection: 'row', gap: 6 },
  availChip: { flex: 1, height: 38, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  availChipText: { fontFamily: fonts.semibold, fontSize: 14 },
  stripe: { borderRadius: 30, padding: 16, gap: 12, marginBottom: 10 },
  stripeText: { fontFamily: fonts.medium, fontSize: 14 },
  next: { borderRadius: 34, paddingVertical: 16, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 10 },
  nextLabel: { fontFamily: fonts.regular, fontSize: 13 },
  nextBig: { fontFamily: fonts.semibold, fontSize: 58, letterSpacing: -3.4, lineHeight: 62 },
  nextWho: { fontFamily: fonts.regular, fontSize: 14, color: '#FFFFFF' },
  tiles: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  tile: { flex: 1, borderRadius: 26, paddingVertical: 12, paddingHorizontal: 14 },
  tileBig: { fontFamily: fonts.semibold, fontSize: 24, letterSpacing: -1 },
  tileSmall: { fontFamily: fonts.medium, fontSize: 12 },
  list: { borderRadius: 30, padding: 6, marginBottom: 10 },
  listGap: { marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10 },
  time: { fontFamily: fonts.semibold, fontSize: 20, letterSpacing: -0.6, width: 56 },
  rowName: { fontFamily: fonts.semibold, fontSize: 15 },
  rowSub: { fontFamily: fonts.regular, fontSize: 13 },
  pill: { height: 26, paddingHorizontal: 10, borderRadius: 999, justifyContent: 'center' },
  pillText: { fontFamily: fonts.semibold, fontSize: 12 },
  dashed: { width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, borderStyle: 'dashed', },
  send: { height: 36, paddingHorizontal: 14, borderRadius: 999, justifyContent: 'center' },
  sendText: { fontFamily: fonts.semibold, fontSize: 14 },
  icon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  docs: { borderRadius: 30, padding: 16, gap: 10, marginBottom: 10 },
  docsRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  docsHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  docsIcon: { width: 44, height: 44, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  docsTitle: { fontFamily: fonts.semibold, fontSize: 17, color: '#FFFFFF', letterSpacing: -0.3 },
  docsSub: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  docsBtns: { flexDirection: 'row', gap: 8 },
  docsBtn: { flex: 1, height: 44, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  docsBtnText: { fontFamily: fonts.semibold, fontSize: 14 },
});
