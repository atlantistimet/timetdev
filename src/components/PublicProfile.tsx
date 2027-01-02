import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/Pressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { identityOf } from '@/lib/identity';
import { Avatar } from '@/components/Avatar';
import { ProfileTap } from '@/components/ProfileTap';
import { Body, Button, LoadingView, Screen, Spacer, Title } from '@/components/ui';
import { PostCard } from '@/components/PostCard';
import { SafetySheet } from '@/components/SafetySheet';
import { ServiceCard } from '@/components/ServiceCard';
import { listCovers } from '@/lib/service-media';
import { type MediaItem } from '@/lib/media';
import { ReviewReply } from '@/components/ReviewReply';
import { useAuth } from '@/lib/auth';
import { followInfo, loadPosts, setFollow, type Post } from '@/lib/feed';
import { cleanTitle, fitsNow, formatEuro, listSellerServices, type SlotService } from '@/lib/booking';
import { offerApplies } from '@/lib/validity';
import { listSellerOffers, offerPriceText, validityText, type Offer } from '@/lib/offers';
import { loadReviews, type Review, type ReviewSummary } from '@/lib/reviews';
import { shareText } from '@/lib/slot-links';
import { isReservedHandle, profileUrl } from '@/lib/handles';
import { GuestSheet, type GuestAction } from '@/components/GuestSheet';
import { loadProfileByHandle, loadProfileLink, type PublicProfile } from '@/lib/public-profile';
import { loadSellerPlaceNames, type PublicPlace, type SellerAreaRow } from '@/lib/seller-places';
import { loadCategories, loadSellerStats, loadSellers, type Category, type Seller, type SellerStats } from '@/lib/explore';
import { fonts, radius, useTheme } from '@/theme';

const GREEN = '#34C759';

type Follow = { following: boolean; followers: number; followingCount: number };
type Loaded = { sellerPlaces: { places: PublicPlace[]; areas: SellerAreaRow[] }; link: string | null; profile: PublicProfile; seller: Seller | null; stats: SellerStats | null; categories: Category[]; services: SlotService[]; covers: Record<string, MediaItem>; offers: Offer[]; posts: Post[]; reviews: Review[]; summary: ReviewSummary; follow: Follow; nowMs: number } | 'missing';

/**
 * Profilo pubblico (timeet.world/<handle>). Chi è entrato lo vede dentro l'app; chi non è entrato lo vede in sola lettura:
 * in alto «Accedi», e Prenota, Scrivi, Segui, servizi, offerte, post e segnalazioni aprono il foglio che chiede di entrare
 * (poi si torna qui). Decisione di Nicolò del 4 dicembre 2026, ipotesi A.
 */
export default function PublicProfileScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { session } = useAuth();
  const { handle } = useLocalSearchParams<{ handle: string }>();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [safety, setSafety] = useState<null | { type: 'profile' | 'review'; id: string; userId: string | null; name: string; start: 'menu' | 'report' }>(null);
  const [tab, setTab] = useState<'services' | 'offers' | 'posts' | 'reviews'>('services');
  const [gate, setGate] = useState<GuestAction | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const tabsY = useRef(0);
  const guest = !session;

  useEffect(() => {
    let alive = true;
    (async () => {
      const profile = handle ? await loadProfileByHandle(handle) : null;
      let result: Loaded = 'missing';
      if (profile) {
        const me = session?.user.id ?? '';
        const [services, offers, postsResult, follow, rev] = await Promise.all([
          listSellerServices(profile.id),
          listSellerOffers(profile.id),
          loadPosts(me, { kind: 'author', authorId: profile.id }),
          followInfo(me, profile.id),
          loadReviews(profile.id),
        ]);
        const covers = await listCovers([...services.map((x) => x.id), ...offers.map((x) => x.service_id)]);
        const [stats, sellers, categories, link, sellerPlaces] = await Promise.all([loadSellerStats([profile.id]), loadSellers([profile.id]), loadCategories(i18n.language), loadProfileLink(profile.id), loadSellerPlaceNames(profile.id)]);
        result = { sellerPlaces, link, profile, seller: sellers[profile.id] ?? null, stats: stats[profile.id] ?? null, categories, services, covers, offers, posts: postsResult.posts, reviews: rev.reviews, summary: rev.summary, follow, nowMs: Date.now() };
      }
      if (alive) setLoaded(result);
    })();
    return () => {
      alive = false;
    };
  }, [handle, session?.user.id, reloadKey, i18n.language]);

  // da non entrati un indirizzo come /seller o /login non è un profilo: si va al benvenuto
  if (guest && handle && isReservedHandle(handle)) return <Redirect href="/welcome" />;
  if (!loaded) return <LoadingView />;
  if (loaded === 'missing') {
    return (
      <Screen>
        <Title>{t('publicProfile.notFound')}</Title>
        <Spacer />
        <Button title={t(guest ? 'publicProfile.guest.discover' : 'common.back')} variant="ghost" onPress={() => router.replace(guest ? '/welcome' : '/services')} />
      </Screen>
    );
  }

  const { sellerPlaces, link, profile, seller, stats, categories, services, covers, offers, posts, reviews, summary, follow, nowMs } = loaded;
  const isFollowing = following ?? follow.following;
  const mine = session?.user.id === profile.id;
  const profileEmoji = categories.find((c) => c.key === seller?.categories[0])?.emoji ?? null;
  const where = [...new Set(services.flatMap((s) => s.places))];
  const who = identityOf({ ...profile, avatar_path: seller?.avatar_path ?? profile.avatar_path });
  const callableNow = !!profile.available_until && new Date(profile.available_until).getTime() > nowMs;
  const rateService = services.find((s) => s.kind === 'per_minute');
  const bookable = services.filter((s) => s.kind !== 'per_minute');
  // «Prenota subito»: venditore Disponibile ora e tempo almeno per la durata minima (slot e servizi a tempo, non pacchetti)
  const quickFor = (serviceId: string, kind: string, minutes: number, offer?: Offer) => {
    if (mine || !callableNow || kind !== 'slot') return { quick: null, note: null };
    const ok = fitsNow(profile.available_until, nowMs, minutes) && (!offer || offerApplies(offer.validity, new Date(nowMs), new Date(nowMs + minutes * 60_000)));
    if (!ok) return { quick: null, note: t('book.notNowNote') };
    const params = offer ? { serviceId, offerId: offer.id, instant: '1' } : { serviceId, instant: '1' };
    return { quick: { label: t('book.bookNow'), onPress: gated('book', () => router.push({ pathname: '/book', params })) }, note: null };
  };
  const kindOf = (serviceId: string) => services.find((x) => x.id === serviceId)?.kind ?? 'slot';
  const avg = stats?.rating_avg ?? (summary.count > 0 ? summary.average : null);
  const hours = stats?.hours_shared ?? 0;
  const rateText = rateService ? t('explore.perMin', { price: formatEuro(rateService.rate_cents_per_min ?? 0, i18n.language) }) : null;
  const priceText = (s: SlotService) =>
    s.kind === 'per_minute' ? t('explore.perMin', { price: formatEuro(s.rate_cents_per_min ?? 0, i18n.language) }) : s.pricing === 'timed' ? t('explore.perHour', { price: formatEuro(s.price_cents, i18n.language) }) : formatEuro(s.price_cents, i18n.language);
  const metaText = (s: SlotService) =>
    [s.kind === 'package' ? t('book.packageShort', { count: s.sessions ?? 0 }) : s.kind === 'per_minute' ? null : s.pricing === 'timed' ? t('explore.timedRange', { min: s.duration_min, max: s.max_duration_min ?? s.duration_min }) : t('explore.minutes', { n: s.duration_min }), s.places.map((p) => t(`places.${p}`)).join(', ')]
      .filter(Boolean)
      .join(' · ');
  const tabs: { key: typeof tab; label: string }[] = [
    { key: 'posts', label: t('publicProfile.posts') },
    { key: 'services', label: t('publicProfile.services') },
    { key: 'offers', label: t('publicProfile.offers') },
    { key: 'reviews', label: t('publicProfile.tabReviews') },
  ];
  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/services'));
  const onBook = () => {
    if (bookable.length === 1) router.push({ pathname: '/service/[id]', params: { id: bookable[0].id } });
    else {
      // più servizi: si apre l'elenco e si scorre fino a lì (se la scheda era già aperta, altrimenti non si vedrebbe nulla)
      setTab('services');
      scrollRef.current?.scrollTo({ y: Math.max(tabsY.current - 8, 0), animated: true });
    }
  };
  const topOffer = offers[0];

  const goReviews = () => {
    setTab('reviews');
    scrollRef.current?.scrollTo({ y: Math.max(tabsY.current - 8, 0), animated: true });
  };
  const openLink = (raw: string) => {
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    if (Platform.OS === 'web') window.open(url, '_blank', 'noopener');
    else void Linking.openURL(url);
  };
  const dist = [5, 4, 3, 2, 1].map((n) => reviews.filter((r) => Math.round(r.rating) === n).length);
  const shareProfile = () => void shareText(profileUrl(profile.handle ?? handle));
  // da non entrati ogni azione apre il foglio «Entra su Timeet»
  const gated = (action: GuestAction, run: () => void) => () => (guest ? setGate(action) : run());
  const toggleFollow = async () => {
    const next = !isFollowing;
    setFollowing(next);
    if (await setFollow(session?.user.id ?? '', profile.id, next)) setFollowing(!next);
  };
  const goChat = () => router.push({ pathname: '/chat/[userId]', params: { userId: profile.id } });
  const hoursText = `${hours >= 10 ? Math.round(hours) : hours.toFixed(1).replace('.0', '').replace('.', ',')} h`;

  return (
    <Screen bare scrollRef={scrollRef}>
      <View style={styles.body}>
        {guest ? (
          <View style={styles.topRow}>
            <Text style={[styles.brand, { color: theme.text }]}>timeet</Text>
            <Pressable accessibilityRole="button" onPress={() => setGate('other')} style={[styles.signIn, { backgroundColor: theme.surface }]}>
              <Text style={[styles.signInText, { color: theme.text }]}>{t('publicProfile.guest.signIn')}</Text>
            </Pressable>
          </View>
        ) : (
        <View style={styles.topRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('publicProfile.back')} onPress={goBack} style={styles.iconBtn}>
            <Ionicons name="chevron-back" size={26} color={theme.text} />
          </Pressable>
          <Text numberOfLines={1} style={[styles.handleTitle, { color: theme.text }]}>{profile.handle ? `@${profile.handle}` : ''}</Text>
          <View style={{ flexDirection: 'row' }}>
            {!mine ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t('feed.menu')} onPress={() => setSafety({ type: 'profile', id: profile.id, userId: profile.id, name: profile.full_name, start: 'menu' })} style={styles.iconBtn}>
                <Ionicons name="ellipsis-horizontal" size={24} color={theme.text} />
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel={t('profile.share')} onPress={shareProfile} style={styles.iconBtn}>
              <Ionicons name="share-outline" size={24} color={theme.text} />
            </Pressable>
          </View>
        </View>
        )}

        <View style={styles.head}>
          <View style={[styles.ring, callableNow && { borderColor: GREEN }]}>
            <Avatar name={who.name} seed={profile.id} size={callableNow ? 96 : 108} round={who.logo ? (callableNow ? 28 : 31) : callableNow ? 48 : 54} logo={who.logo} path={who.logo ? who.path : seller?.avatar_path} />
          </View>
          <View style={styles.headRight}>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.name, { color: theme.text }]}>{who.name}</Text>
            {who.person || profile.role_title || profile.city ? <Text numberOfLines={1} style={[styles.sub, { color: theme.muted }]}>{[who.person, profile.role_title, profile.city].filter(Boolean).join(' · ')}</Text> : null}
            <View style={styles.counters}>
              <View style={styles.counter}>
                <Text numberOfLines={1} style={[styles.numBig, { color: theme.text }]}>{String(stats?.sessions_count ?? 0)}</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.numSmall, { color: theme.muted }]}>{t('publicProfile.statSessions')}</Text>
              </View>
              <Pressable accessibilityRole="button" onPress={goReviews} style={styles.counter}>
                <Text numberOfLines={1} style={[styles.numBig, { color: theme.text }]}>{avg ? `${Number(avg).toFixed(1).replace('.', ',')} ★` : '–'}</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.numSmall, styles.underlined, { color: theme.muted }]}>{t('publicProfile.statReviews')}</Text>
              </Pressable>
              <View style={styles.counter}>
                <Text numberOfLines={1} style={[styles.numBig, { color: theme.text }]}>{hoursText}</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.numSmall, { color: theme.muted }]}>{t('publicProfile.statHours')}</Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.who}>
          {profile.bio ? <Text style={[styles.bio, { color: theme.text }]}>{profile.bio}</Text> : null}
          {link ? (
            <Pressable accessibilityRole="link" onPress={() => openLink(link)} style={styles.linkRow}>
              <Ionicons name="link-outline" size={16} color={theme.text} />
              <Text numberOfLines={1} style={[styles.linkText, { color: theme.text }]}>{link.replace(/^https?:\/\//i, '').replace(/\/$/, '')}</Text>
            </Pressable>
          ) : null}
          {where.length > 0 ? (
            <Text style={[styles.placesLine, { color: theme.muted }]}>{where.map((p) => (p === 'sede' && sellerPlaces.places.length > 0 ? sellerPlaces.places.map((x) => x.name).join(', ') : p === 'domicilio' && sellerPlaces.areas.length > 0 ? t('book.homeIn', { city: [...new Set(sellerPlaces.areas.map((x) => x.city))].join(', ') }) : t(`places.${p}`))).join(' · ')}</Text>
          ) : null}
          <View style={styles.followLine}>
            <Pressable accessibilityRole="button" onPress={gated('other', () => router.push({ pathname: '/connections', params: { id: profile.id, tab: 'followers', name: profile.full_name } }))}>
              <Text style={[styles.placesLine, { color: theme.muted }]}>
                <Text style={{ color: theme.text, fontFamily: fonts.semibold }}>{follow.followers + (following === null || following === follow.following ? 0 : following ? 1 : -1)}</Text>
                {` ${t('publicProfile.followers')}`}
              </Text>
            </Pressable>
            <Text style={[styles.placesLine, { color: theme.muted }]}>·</Text>
            <Pressable accessibilityRole="button" onPress={gated('other', () => router.push({ pathname: '/connections', params: { id: profile.id, tab: 'following', name: profile.full_name } }))}>
              <Text style={[styles.placesLine, { color: theme.muted }]}>
                <Text style={{ color: theme.text, fontFamily: fonts.semibold }}>{follow.followingCount}</Text>
                {` ${t('publicProfile.followingLabel')}`}
              </Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.actions}>
          {mine ? (
            <>
              <Pressable accessibilityRole="button" onPress={() => router.push('/profile-edit')} style={[styles.action, { backgroundColor: theme.accent, flex: 1 }]}>
                <Text style={[styles.actionText, { color: theme.onAccent }]}>{t('publicProfile.editMine')}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t('profile.share')} onPress={shareProfile} style={[styles.action, { backgroundColor: theme.surface, width: 48 }]}>
                <Ionicons name="share-outline" size={21} color={theme.text} />
              </Pressable>
            </>
          ) : (
            <>
              {bookable.length > 0 ? (
                <Pressable accessibilityRole="button" onPress={() => gated('book', onBook)()} style={[styles.action, { backgroundColor: theme.accent, flex: 1.5 }]}>
                  <Text style={[styles.actionText, { color: theme.onAccent }]}>{t('publicProfile.book')}</Text>
                </Pressable>
              ) : rateService ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={!callableNow}
                  onPress={gated('book', () => router.push({ pathname: '/call-start', params: { serviceId: rateService.id } }))}
                  style={[styles.action, { backgroundColor: theme.accent, flex: 1.5, opacity: callableNow ? 1 : 0.5 }]}>
                  <Text style={[styles.actionText, { color: theme.onAccent }]}>{callableNow ? t('publicProfile.callWithRate', { rate: rateText }) : t('publicProfile.callUnavailable')}</Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" onPress={gated('write', goChat)} style={[styles.action, { backgroundColor: theme.ink, flex: 1 }]}>
                <Text style={[styles.actionText, { color: theme.inkOn }]}>{t('publicProfile.write')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(isFollowing ? 'publicProfile.unfollow' : 'publicProfile.follow')}
                onPress={gated('follow', () => void toggleFollow())}
                style={[styles.action, { backgroundColor: isFollowing ? theme.accent : theme.surface, width: 48 }]}>
                <Ionicons name={isFollowing ? 'checkmark' : 'person-add-outline'} size={21} color={isFollowing ? theme.onAccent : theme.text} />
              </Pressable>
            </>
          )}
        </View>

        <View accessibilityRole="tablist" onLayout={(e) => { tabsY.current = e.nativeEvent.layout.y; }} style={[styles.tabs, { borderBottomColor: theme.fill }]}>
          {tabs.map((x) => (
            <Pressable key={x.key} accessibilityRole="tab" accessibilityState={{ selected: tab === x.key }} onPress={() => setTab(x.key)} style={[styles.tab, tab === x.key && { borderBottomColor: theme.accent }]}>
              <Text style={[styles.tabText, { color: tab === x.key ? theme.text : theme.muted, fontFamily: tab === x.key ? fonts.semibold : fonts.medium }]}>{x.label}</Text>
            </Pressable>
          ))}
        </View>

        {tab === 'posts' ? (
          <>
            {posts.length === 0 ? <Body muted>{t('publicProfile.noPosts')}</Body> : null}
            {posts.map((post) =>
              guest ? (
                // in sola lettura: il post si vede, ma un tocco (mi piace, commenti, tag) chiede di entrare
                <Pressable key={post.id} accessibilityRole="button" onPress={() => setGate('other')}>
                  <View pointerEvents="none">
                    <PostCard post={post} userId="" nowMs={nowMs} onDeleted={() => setReloadKey((k) => k + 1)} />
                  </View>
                </Pressable>
              ) : (
                <PostCard key={post.id} post={post} userId={session?.user.id ?? ''} nowMs={nowMs} onDeleted={() => setReloadKey((k) => k + 1)} />
              ),
            )}
          </>
        ) : tab === 'services' ? (
          <>
            {topOffer ? (
              <Pressable accessibilityRole="button" onPress={() => setTab('offers')} style={[styles.offerBanner, { backgroundColor: theme.accent }]}>
                <Text numberOfLines={1} style={[styles.offerTitle, { color: theme.onAccent }]}>{t('publicProfile.offerBanner', { title: topOffer.service_title, price: offerPriceText(topOffer, i18n.language, t) })}</Text>
                <Ionicons name="chevron-forward" size={18} color={theme.onAccent} />
              </Pressable>
            ) : null}
            {services.length === 0 ? <Body muted>{t('publicProfile.noServices')}</Body> : null}
            <View style={styles.grid}>
              {services.map((s) => (
                <ServiceCard key={s.id} id={s.id} title={cleanTitle(s.title)} price={priceText(s)} meta={metaText(s)} cover={covers[s.id]} emoji={profileEmoji} liveLabel={t('explore.nowShort')} {...quickFor(s.id, s.kind, s.duration_min)} onPress={gated('book', () => router.push({ pathname: '/service/[id]', params: { id: s.id } }))} />
              ))}
            </View>
          </>
        ) : tab === 'reviews' ? (
          <>
            {reviews.length === 0 ? <Body muted>{t('reviews.none')}</Body> : null}
            {reviews.length > 0 ? (
              <View style={[styles.sumCard, { backgroundColor: theme.surface }]}>
                <View style={styles.sumLeft}>
                  <Text style={[styles.sumBig, { color: theme.text }]}>{Number(summary.average).toFixed(1).replace('.', ',')}</Text>
                  <Text style={[styles.sumStars, { color: theme.text }]}>{'★'.repeat(Math.round(summary.average))}</Text>
                  <Text style={[styles.numSmall, { color: theme.muted }]}>{t('publicProfile.reviewsCount', { count: summary.count })}</Text>
                </View>
                <View style={styles.sumBars}>
                  {dist.map((n, i) => (
                    <View key={i} style={styles.barRow}>
                      <Text style={[styles.barLabel, { color: theme.muted }]}>{5 - i}</Text>
                      <View style={[styles.barTrack, { backgroundColor: theme.fill }]}>
                        <View style={[styles.barFill, { backgroundColor: theme.ink, width: `${summary.count ? (n / summary.count) * 100 : 0}%` }]} />
                      </View>
                      <Text style={[styles.barCount, { color: theme.muted }]}>{n}</Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
            {reviews.map((r) => (
              <View key={r.id} style={[styles.review, { backgroundColor: theme.surface }]}>
                <View style={styles.reviewHead}>
                  {r.author_handle ? <ProfileTap userId="" handle={r.author_handle}><Avatar name={r.author_name || '?'} seed={r.author_name} size={36} round={18} /></ProfileTap> : <Avatar name={r.author_name || '?'} seed={r.author_name} size={36} round={18} />}
                  <View style={styles.rowBody}>
                    <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.text, fontSize: 15 }]}>{r.author_name}</Text>
                    <Text style={[styles.rowMeta, { color: theme.muted }]}>{new Date(r.created_at).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' })}</Text>
                  </View>
                  <Text style={[styles.reviewStars, { color: theme.text }]}>{'★'.repeat(Math.round(r.rating))}</Text>
                  {!mine ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={t('safety.report')} hitSlop={8} onPress={gated('other', () => setSafety({ type: 'review', id: r.id, userId: null, name: r.author_name, start: 'report' }))}>
                      <Ionicons name="flag-outline" size={16} color={theme.muted} />
                    </Pressable>
                  ) : null}
                </View>
                {r.body ? <Text style={[styles.reviewBody, { color: theme.text }]}>{r.body}</Text> : null}
                <ReviewReply reviewId={r.id} reply={r.reply} sellerName={profile.full_name} canReply={mine} onDone={() => setReloadKey((k) => k + 1)} />
              </View>
            ))}
          </>
        ) : (
          <>
            {offers.length === 0 ? <Body muted>{t('publicProfile.noOffers')}</Body> : null}
            <View style={styles.grid}>
              {offers.map((o) => (
                <ServiceCard key={o.id} id={o.service_id} title={cleanTitle(o.service_title)} price={offerPriceText(o, i18n.language, t)} meta={validityText(o.validity, i18n.language, t)} cover={covers[o.service_id]} emoji={profileEmoji} badge={o.discount_pct ? `−${o.discount_pct}%` : null} liveLabel={t('explore.nowShort')} {...quickFor(o.service_id, kindOf(o.service_id), o.duration_min, o)} onPress={gated('book', () => router.push({ pathname: '/book', params: { serviceId: o.service_id, offerId: o.id } }))} />
              ))}
            </View>
          </>
        )}
        <View style={{ height: 120 }} />
      </View>
      <GuestSheet action={gate} name={profile.full_name} returnPath={`/${profile.handle ?? handle}`} onClose={() => setGate(null)} />
      {safety ? <SafetySheet visible onClose={() => setSafety(null)} entityType={safety.type} entityId={safety.id} userId={safety.userId} name={safety.name} start={safety.start} onDone={(w) => w === 'blocked' && router.back()} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { fontFamily: fonts.semibold, fontSize: 24, letterSpacing: -1, paddingLeft: 4 },
  signIn: { height: 36, paddingHorizontal: 16, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  signInText: { fontFamily: fonts.semibold, fontSize: 15 },
  followLine: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  body: { paddingHorizontal: 16, paddingTop: 4, gap: 10 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  handleTitle: { flex: 1, textAlign: 'center', fontFamily: fonts.semibold, fontSize: 17, letterSpacing: -0.3 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 2 },
  ring: { width: 112, height: 112, borderRadius: 56, borderWidth: 4, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  headRight: { flex: 1, minWidth: 0, gap: 2 },
  counters: { flexDirection: 'row', marginTop: 8, gap: 6 },
  counter: { flex: 1, minWidth: 0 },
  numBig: { fontFamily: fonts.semibold, fontSize: 16, letterSpacing: -0.4 },
  numSmall: { fontFamily: fonts.medium, fontSize: 11 },
  underlined: { textDecorationLine: 'underline' },
  who: { paddingHorizontal: 4, gap: 4, marginTop: 4 },
  name: { fontFamily: fonts.semibold, fontSize: 20, letterSpacing: -0.7 },
  sub: { fontFamily: fonts.medium, fontSize: 13 },
  bio: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 21 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  linkText: { fontFamily: fonts.semibold, fontSize: 14, textDecorationLine: 'underline', flexShrink: 1 },
  placesLine: { fontFamily: fonts.medium, fontSize: 13 },
  faces: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4 },
  facesRow: { flexDirection: 'row' },
  face: { borderWidth: 2, borderRadius: 20 },
  facesText: { flex: 1, fontSize: 14 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  action: { height: 48, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  actionText: { fontFamily: fonts.semibold, fontSize: 16 },
  tabs: { flexDirection: 'row', gap: 22, marginTop: 6, marginHorizontal: 4, borderBottomWidth: 1 },
  tab: { paddingBottom: 9, marginBottom: -1, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabText: { fontSize: 15 },
  sumCard: { flexDirection: 'row', alignItems: 'center', gap: 16, borderRadius: 22, padding: 14 },
  sumLeft: { alignItems: 'center' },
  sumBig: { fontFamily: fonts.semibold, fontSize: 38, letterSpacing: -1.6, lineHeight: 42 },
  sumStars: { fontSize: 15, letterSpacing: 1 },
  sumBars: { flex: 1, gap: 5 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  barLabel: { width: 10, fontFamily: fonts.medium, fontSize: 11 },
  barTrack: { flex: 1, height: 6, borderRadius: 3, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3 },
  barCount: { width: 14, textAlign: 'right', fontFamily: fonts.medium, fontSize: 11 },
  review: { borderRadius: 22, padding: 14, gap: 8 },
  reviewHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  reviewStars: { fontSize: 14 },
  reviewBody: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 21 },
  offerBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14 },
  offerTitle: { flex: 1, fontFamily: fonts.semibold, fontSize: 14 },
  card: { borderRadius: 22, paddingHorizontal: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderTopWidth: StyleSheet.hairlineWidth },
  rowTile: { width: 44, height: 44, borderRadius: 14 },
  rowBody: { flex: 1, gap: 1 },
  rowTitle: { fontFamily: fonts.semibold, fontSize: 16 },
  rowMeta: { fontFamily: fonts.medium, fontSize: 13 },
  rowPrice: { fontFamily: fonts.semibold, fontSize: 16 },
});
