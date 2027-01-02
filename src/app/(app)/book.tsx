import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SheetModal } from '@/components/SheetModal';
import { Pressable } from '@/components/Pressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { PaymentForm } from '@/components/PaymentForm';
import { BusinessRow, useBusiness } from '@/components/BusinessRow';
import { AddressFields } from '@/components/AddressFields';
import { addressComplete, formatAddress } from '@/lib/address';
import { EMPTY_ADDRESS, type AddressValue } from '@/lib/geo';
import { f24DueDate } from '@/lib/f24';
import { feeBreakdown } from '@/lib/pricing';
import { identityOf, shortName } from '@/lib/identity';
import { Avatar } from '@/components/Avatar';
import { ProfileTap } from '@/components/ProfileTap';
import { Emoji } from '@/components/Emoji';
import { ServiceHero } from '@/components/ServiceHero';
import { TierLines } from '@/components/TierLines';
import { ActionBar, Body, Button, ErrorText, LoadingView, Screen, Spacer, Title } from '@/components/ui';
import { loadCategories, loadSellerStats, loadSellers, type Seller } from '@/lib/explore';
import { fonts, pastelFor, radius, useTheme } from '@/theme';
import {
  createBookingPayment,
  createPackagePayment,
  cleanTitle,
  formatEuro,
  isTimed,
  loadExactSlot,
  loadLinkSlots,
  checkHomeArea,
  loadOpenSlots,
  loadLinkService,
  loadSlotService,
  priceFor,
  minutesLeftNow,
  timedOptions,
  type AreaStatus,
  type OpenSlot,
  type PaymentIntentInfo,
  type SlotService,
} from '@/lib/booking';
import { discountedCents, offerApplies, type Validity } from '@/lib/validity';
import { requestPushPrompt } from '@/lib/push';
import { loadLinkByCode, type SlotLink } from '@/lib/slot-links';
import { finalPriceCents, loadOffer, type Offer } from '@/lib/offers';
import { loadServiceTiers, type Tier } from '@/lib/cancel-policy';
import { type MediaItem } from '@/lib/media';
import { listPhotos } from '@/lib/service-media';
import { type Place } from '@/lib/my-services';
import { loadServicePlaces, type ServicePlaces } from '@/lib/seller-places';
import { PlaceCard } from '@/components/PlaceCard';

type Loaded = { service: SlotService; offer: Offer | null; link: SlotLink | null; slots: OpenSlot[]; tiers: Tier[]; servicePlaces: ServicePlaces; photos: MediaItem[]; seller: Seller | null; rating: number | null; emoji: string | null; nowMs: number } | 'missing';

/** Raggruppa gli orari di un giorno in fasce fisse di 3 ore (9–12, 12–15…): compaiono solo quelle con orari liberi. */
const BAND_HOURS = 3;
function splitIntoBands(slots: OpenSlot[]): { from: number; slots: OpenSlot[] }[] {
  const byBand = new Map<number, OpenSlot[]>();
  for (const sl of slots) {
    const from = Math.floor(new Date(sl.starts_at).getHours() / BAND_HOURS) * BAND_HOURS;
    byBand.set(from, [...(byBand.get(from) ?? []), sl]);
  }
  return [...byBand.entries()].sort((x, y) => x[0] - y[0]).map(([from, list]) => ({ from, slots: list }));
}

export default function BookScreen() {
  const { t, i18n } = useTranslation();
  const { serviceId, offerId, code, instant } = useLocalSearchParams<{ serviceId?: string; offerId?: string; code?: string; instant?: string }>();
  const isInstant = instant === '1' && !code;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [slotId, setSlotId] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]); // pacchetto: inizi (ISO) delle sessioni scelte
  const [place, setPlace] = useState<Place | null>(null);
  const [address, setAddress] = useState<AddressValue>(EMPTY_ADDRESS);
  const [area, setArea] = useState<{ key: string; result: AreaStatus | null } | null>(null);
  const [starting, setStarting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [payment, setPayment] = useState<PaymentIntentInfo | null>(null);
  const [paid, setPaid] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [band, setBand] = useState<number | null>(null); // indice della fascia scelta nel giorno
  const [units, setUnits] = useState<number | null>(null); // blocchi di fila o minuti scelti (servizi con più durate)
  const [altSlots, setAltSlots] = useState<{ units: number; list: OpenSlot[] } | null>(null);
  const theme = useTheme();
  const business = useBusiness(loaded && loaded !== 'missing' ? loaded.service.seller_id : null);

  useEffect(() => {
    let active = true;
    (async () => {
      // da link "Slot singolo" (codice) oppure da servizio/offerta
      const link = code ? await loadLinkByCode(code) : null;
      const linkServiceId = link?.service_id ?? null;
      const service = code ? (linkServiceId ? await loadLinkService(code) : null) : serviceId ? await loadSlotService(serviceId) : null;
      const found = offerId && !code ? await loadOffer(offerId) : null;
      const offer = found && found.active && found.service_id === service?.id ? found : null;
      let result: Loaded = 'missing';
      if (service && !(offerId && !code && !offer) && !(code && !link)) {
        const durationMin = link?.duration_min ?? offer?.duration_min ?? service.duration_min;
        const exact = link?.starts_at ?? null;
        const open = exact
          ? await loadExactSlot(service.seller_id, exact, durationMin)
          : link
            ? await loadLinkSlots(service.seller_id, link.days, link.ranges, durationMin, service.id)
            : await loadOpenSlots(service.seller_id, service.id, offer?.id ?? null, durationMin);
        // l'offerta può restringere a date precise ("giorni"); il resto della sua disponibilità lo calcola il database
        const validity: Validity | null = link ? null : offer?.validity ?? null;
        const slots = validity && !exact
          ? open.filter((s) => offerApplies(validity, new Date(s.starts_at), new Date(new Date(s.starts_at).getTime() + durationMin * 60_000)))
          : open;
        const [tiers, servicePlaces, photos, sellers, stats, categories] = await Promise.all([
          offer?.cancel_tiers ? Promise.resolve(offer.cancel_tiers) : loadServiceTiers(service.seller_id, service.cancel_tiers),
          loadServicePlaces(service),
          listPhotos(service.id).then((list) => list.map((x) => ({ path: x.path, type: x.type }))),
          loadSellers([service.seller_id]),
          loadSellerStats([service.seller_id]),
          loadCategories(i18n.language),
        ]);
        const seller = sellers[service.seller_id] ?? null;
        const emoji = categories.find((c) => c.key === seller?.categories[0])?.emoji ?? null;
        result = { service, offer, link, slots, tiers, servicePlaces, photos, seller, rating: stats[service.seller_id]?.rating_avg ?? null, emoji, nowMs: Date.now() };
      }
      if (active) setLoaded(result);
    })();
    return () => {
      active = false;
    };
  }, [serviceId, offerId, code, i18n.language]);

  // dopo il pagamento, se serve, si propone di attivare le notifiche (la schermata compare solo la prima volta)
  useEffect(() => {
    if (paid) void requestPushPrompt('client');
  }, [paid]);

  // indirizzo a domicilio: appena è completo se ne chiede il verdetto al server (dentro o fuori dall'area del venditore)
  const sellerForArea = loaded && loaded !== 'missing' ? loaded.service.seller_id : null;
  const areaIdForCheck = loaded && loaded !== 'missing' ? loaded.service.area_id : null;
  useEffect(() => {
    if (!sellerForArea || !areaIdForCheck || !addressComplete(address)) return;
    const key = formatAddress(address);
    let active = true;
    const timer = setTimeout(() => {
      void checkHomeArea(sellerForArea, areaIdForCheck, address).then((result) => {
        if (active) setArea({ key, result });
      });
    }, 700);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [sellerForArea, areaIdForCheck, address]);

  useEffect(() => {
    if (!loaded || loaded === 'missing' || units === null) return;
    const s = loaded.service;
    const dur = isTimed(s) ? units : s.duration_min * units;
    // con un'offerta a tempo la durata cambia ma restano la sua disponibilità e la sua validità
    const offer = loaded.offer;
    let alive = true;
    (async () => {
      const open = await loadOpenSlots(s.seller_id, s.id, offer?.id ?? null, dur);
      const list = offer ? open.filter((x) => offerApplies(offer.validity, new Date(x.starts_at), new Date(new Date(x.starts_at).getTime() + dur * 60_000))) : open;
      if (alive) setAltSlots({ units, list });
    })();
    return () => {
      alive = false;
    };
  }, [units, loaded]);

  if (!loaded) return <LoadingView />;
  if (loaded === 'missing') {
    return (
      <Screen>
        <Title>{t('book.title')}</Title>
        <ErrorText>{t(code ? 'book.errors.link_not_found' : 'book.errors.service_not_found')}</ErrorText>
        <Spacer />
        <Button title={t('common.back')} variant="ghost" onPress={() => router.replace('/services')} />
      </Screen>
    );
  }

  const { service, offer, link, slots: baseSlots, tiers, servicePlaces, photos, seller, rating, emoji, nowMs } = loaded;
  // «nel luogo» e «a domicilio» solo se il servizio ha un luogo o un'area (stessa regola del server)
  const places = service.places.filter((p) => (!link || link.places.includes(p)) && (p !== 'sede' || !!servicePlaces.place) && (p !== 'domicilio' || !!servicePlaces.area));
  const chosen: Place | null = place && places.includes(place) ? place : places.length === 1 ? places[0] : null;
  const extraCents = link
    ? chosen === 'domicilio' ? link.extra_travel_cents : chosen === 'sede' ? link.extra_space_cents : 0
    : chosen === 'domicilio' ? servicePlaces.area?.fee_cents ?? 0 : chosen === 'sede' ? servicePlaces.place?.fee_cents ?? 0 : 0;
  // etichetta del luogo: il nome del luogo scelto dal servizio, o la città a domicilio (non più «Nel mio luogo»)
  const placeLabel = (p: Place | null): string | null =>
    p === 'sede' ? servicePlaces.place?.name ?? t('places.sede') : p === 'domicilio' ? (servicePlaces.area ? t('book.homeIn', { city: servicePlaces.area.city }) : t('places.domicilio')) : p ? t(`places.${p}`) : null;
  const isPackage = service.kind === 'package';
  const timed = isTimed(service);
  const blocksMax = service.max_consecutive ?? 1;
  // servizi a tempo o con più blocchi di fila: il cliente sceglie quanto prenotare (non vale per i link;
  // con un'offerta solo se il servizio è a tempo, e lo sconto si applica alla tariffa oraria)
  const timedOffer = !!offer && timed;
  const flexible = !link && (!offer || timedOffer) && service.kind === 'slot' && (timed || blocksMax > 1);
  const allOptions = timed ? timedOptions(service) : Array.from({ length: blocksMax }, (_, i) => i + 1);
  // «Prenota subito»: solo le durate che finiscono entro la disponibilità del venditore (stessa regola del server)
  const leftMin = isInstant ? minutesLeftNow(seller?.available_until, nowMs) : Infinity;
  const unitMinutes = (n: number) => (timed ? n : service.duration_min * n);
  const options = isInstant ? allOptions.filter((o) => unitMinutes(o) <= leftMin) : allOptions;
  const capped = isInstant && options.length < allOptions.length;
  const u = flexible ? (units !== null && options.includes(units) ? units : (options[0] ?? allOptions[0])) : 1;
  const slots = !flexible || u === options[0] ? baseSlots : altSlots?.units === u ? altSlots.list : [];
  const hourly = (cents: number) => Math.round((cents * u) / 60); // stesso calcolo del server
  const priceCents = link ? discountedCents(link.price_cents, link.discount_pct) : timedOffer ? hourly(finalPriceCents(offer)) : offer ? finalPriceCents(offer) : flexible ? priceFor(service, u) : service.price_cents;
  const durationMin = link ? link.duration_min : flexible ? (timed ? u : service.duration_min * u) : (offer?.duration_min ?? service.duration_min);
  const fmtDur = (m: number) => (m < 60 ? `${m}'` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}'` : ''}`);
  const pickUnits = (next: number) => {
    setUnits(next);
    setSlotId(null);
  };
  const discountPct = (link ?? offer)?.discount_pct ?? 0;
  const baseCents = link ? link.price_cents : timedOffer ? hourly(offer.price_cents) : offer ? offer.price_cents : flexible ? priceFor(service, u) : service.price_cents;
  const sessions = service.sessions ?? 1;
  const pickedMs = picked.map((iso) => new Date(iso).getTime()).sort((a, b) => a - b);
  const clashes = (iso: string) => {
    const ms = new Date(iso).getTime();
    return pickedMs.some((p) => ms < p + durationMin * 60_000 && p < ms + durationMin * 60_000);
  };
  const togglePicked = (iso: string) =>
    setPicked((cur) => (cur.includes(iso) ? cur.filter((x) => x !== iso) : cur.length >= sessions || clashes(iso) ? cur : [...cur, iso]));

  const startPackage = async () => {
    if (!chosen || picked.length !== sessions) return;
    if (chosen === 'domicilio' && !areaOk) return setErrorKey('book.errors.address_required');
    setStarting(true);
    setErrorKey(null);
    const result = await createPackagePayment({ serviceId: service.id, startsAt: picked, place: chosen, clientAddress: chosen === 'domicilio' ? address : undefined, asBusiness: business.asBusiness });
    setStarting(false);
    if (result.payment) setPayment({ booking_id: '', ...result.payment });
    else setErrorKey(result.errorKey);
  };

  const start = async () => {
    const slot = slots.find((s) => s.id === slotId);
    if (!slot || !chosen) return;
    if (chosen === 'domicilio' && !areaOk) return setErrorKey('book.errors.address_required');
    setStarting(true);
    setErrorKey(null);
    const result = await createBookingPayment({ serviceId: link ? undefined : service.id, code: link?.code, startsAt: slot.starts_at, place: chosen, clientAddress: chosen === 'domicilio' ? address : undefined, offerId: offer?.id, slots: flexible && !timed ? u : undefined, durationMin: flexible && timed ? u : undefined, asBusiness: business.asBusiness });
    setStarting(false);
    if (result.payment) setPayment(result.payment);
    else setErrorKey(result.errorKey);
  };

  const startInstant = async () => {
    if (!chosen) return;
    if (chosen === 'domicilio' && !areaOk) return setErrorKey('book.errors.address_required');
    setStarting(true);
    setErrorKey(null);
    const result = await createBookingPayment({ serviceId: service.id, startsAt: new Date().toISOString(), place: chosen, clientAddress: chosen === 'domicilio' ? address : undefined, offerId: offer?.id, instant: true, slots: flexible && !timed ? u : undefined, durationMin: flexible && timed ? u : undefined, asBusiness: business.asBusiness });
    setStarting(false);
    if (result.payment) setPayment(result.payment);
    else setErrorKey(result.errorKey);
  };

  const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const byDay = new Map<string, OpenSlot[]>();
  for (const slot of slots) {
    const k = dayKey(new Date(slot.starts_at));
    byDay.set(k, [...(byDay.get(k) ?? []), slot]);
  }
  const strip = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + i);
    return d;
  });
  const activeDay = day ?? strip.map(dayKey).find((k) => byDay.has(k)) ?? null;
  const allDaySlots = activeDay ? byDay.get(activeDay) ?? [] : [];
  // fasce di 3 ore in 3 ore (9–12, 12–15…), solo quelle con orari liberi: sotto compaiono gli orari della fascia scelta
  const bandsOfDay = splitIntoBands(allDaySlots);
  const activeBand = band !== null && band < bandsOfDay.length ? band : 0;
  const daySlots = bandsOfDay.length > 1 ? bandsOfDay[activeBand].slots : allDaySlots;
  const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: 'short' });
  const timeFmt = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' });
  const shortFmt = new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric' });
  const chosenSlot = slots.find((s) => s.id === slotId) ?? null;
  const placeTag = places.length === 1 ? t(`places.${places[0]}`) : null;
  const tag = [`${durationMin} min`, placeTag].filter(Boolean).join(' · ');
  const totalCents = priceCents + extraCents * (isPackage ? sessions : 1);
  const fitsInstant = durationMin <= leftMin;
  // «Sessione immediata» anche da qui: venditore Disponibile ora, slot o servizio a tempo (non pacchetti né link), tempo per almeno la durata minima
  const minNowMin = offer?.duration_min ?? service.duration_min;
  const canInstant = !isInstant && !link && service.kind === 'slot' && minutesLeftNow(seller?.available_until, nowMs) >= minNowMin && (!offer || offerApplies(offer.validity, new Date(nowMs), new Date(nowMs + minNowMin * 60_000)));
  const setInstant = (on: boolean) => router.setParams({ instant: on ? '1' : '' });
  // azienda verso un venditore con ritenuta: si paga il netto (stessa formula del server)
  const withheldCents = business.withholding ? feeBreakdown({ priceCents: totalCents, vatRatePct: business.info.vat_rate, withholding: true }).withholdingCents : 0;
  const dueDay = new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'long' }).format(f24DueDate(new Date()));
  // domicilio: l'indirizzo si controlla sul server appena è completo; «Prenota» resta spento finché non è dentro l'area
  const addrComplete = chosen === 'domicilio' && addressComplete(address);
  const addrKey = addrComplete ? formatAddress(address) : '';
  const areaState: 'idle' | 'checking' | 'ok' | 'out_of_area' | 'not_found' | 'error' = !addrComplete
    ? 'idle'
    : area?.key !== addrKey
      ? 'checking'
      : !area.result
        ? 'error'
        : area.result.status === 'ok' ? 'ok' : area.result.status === 'out_of_area' ? 'out_of_area' : 'not_found';
  const areaOk = areaState === 'ok';
  const areaResult = area?.key === addrKey ? area.result : null;
  const areaMessage =
    areaState === 'ok' && areaResult && 'distance_km' in areaResult ? t('book.areaOk', { km: areaResult.distance_km, radius: areaResult.radius_km })
    : areaState === 'out_of_area' && areaResult && 'distance_km' in areaResult ? t('book.areaOut', { km: areaResult.distance_km, radius: areaResult.radius_km })
    : areaState === 'not_found' ? t('book.areaNotFound')
    : areaState === 'error' ? t('book.areaError')
    : t('book.areaChecking');
  const ready = !!chosen && (chosen !== 'domicilio' || areaOk) && !business.incomplete && (isInstant ? fitsInstant : isPackage ? picked.length === sessions : !!chosenSlot);
  const captionBase = isInstant
    ? t('book.instantCaption')
    : isPackage
      ? t('book.pickSlots', { picked: picked.length, count: sessions })
      : chosenSlot
        ? `${shortFmt.format(new Date(chosenSlot.starts_at))} · ${timeFmt.format(new Date(chosenSlot.starts_at))}`
        : t('book.chooseWhen');
  // accanto al pulsante: quando e dove (il nome del luogo)
  const caption = [captionBase, placeLabel(chosen)].filter(Boolean).join(' · ');
  const sellerId = identityOf(seller);
  const capText = t('book.instantMax', {
    name: shortName(sellerId.name, sellerId.logo),
    left: fmtDur(leftMin),
    max: timed ? fmtDur(options[options.length - 1] ?? 0) : t('book.instantMaxBlocks', { count: options[options.length - 1] ?? 0 }),
  });
  const stepper = flexible && options.length > 0 ? (
    <View style={[styles.amount, { backgroundColor: theme.surface }]}>
      <Text style={[styles.amountLabel, { color: theme.muted }]}>{t(isInstant ? (timed ? 'book.howLongNow' : 'book.howManyNow') : timed ? 'book.howLong' : 'book.howMany')}</Text>
      <View style={styles.amountRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="-" disabled={u === options[0]} onPress={() => pickUnits(options[Math.max(0, options.indexOf(u) - 1)])} style={[styles.amountBtn, { backgroundColor: theme.bg, opacity: u === options[0] ? 0.4 : 1 }]}>
          <Text style={[styles.amountBtnText, { color: theme.text }]}>−</Text>
        </Pressable>
        <Text style={[styles.amountBig, { color: theme.text }]}>{timed ? fmtDur(u) : String(u)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="+" disabled={u === options[options.length - 1]} onPress={() => pickUnits(options[Math.min(options.length - 1, options.indexOf(u) + 1)])} style={[styles.amountBtn, { backgroundColor: theme.bg, opacity: u === options[options.length - 1] ? 0.4 : 1 }]}>
          <Text style={[styles.amountBtnText, { color: theme.text }]}>+</Text>
        </Pressable>
      </View>
      {capped && u === options[options.length - 1] ? (
        <View style={[styles.capNote, { backgroundColor: theme.ink }]}>
          <Ionicons name="time-outline" size={16} color={theme.accent} />
          <Text style={[styles.capText, { color: theme.accent }]}>{capText}</Text>
        </View>
      ) : (
        <Text style={[styles.amountNote, { color: theme.muted }]}>
          {timed
            ? t('book.timedNote', { min: options[0], max: options[options.length - 1], rate: formatEuro(timedOffer ? finalPriceCents(offer) : service.price_cents, i18n.language) })
            : t('book.blocksNote', { minutes: durationMin, max: blocksMax })}
        </Text>
      )}
        </View>
  ) : null;
  const go = () => void (isInstant ? startInstant() : isPackage ? startPackage() : start());
  const heroPhoto = photos.find((x) => x.type === 'image');
  const heroImage = link?.preview_path && link.preview_type === 'image' ? { path: link.preview_path, bucket: 'media' as const } : heroPhoto ? { path: heroPhoto.path, bucket: 'service-media' as const } : null;
  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/services'));

  if (paid) {
    const when = payment ? (isInstant ? null : isPackage ? (pickedMs[0] ?? null) : chosenSlot ? new Date(chosenSlot.starts_at).getTime() : null) : null;
    const whenDate = when ? new Date(when) : null;
    const firstName = shortName(sellerId.name, sellerId.logo);
    const dayName = whenDate ? new Intl.DateTimeFormat(i18n.language, { weekday: 'long' }).format(whenDate) : null;
    return (
      <Screen bare>
        <View style={[styles.doneWrap]}>
          <View style={[styles.donePanel, { backgroundColor: theme.accent }]}>
            <View style={styles.doneFaces}>
              <Emoji name="party_popper" size={72} />
              <Avatar name={sellerId.name || '?'} seed={service.seller_id} size={72} round={26} logo={sellerId.logo} path={sellerId.path} />
            </View>
            <Text style={[styles.doneTitle, { color: theme.onAccent }]}>
              {dayName ? t('book.doneTitle', { day: dayName }) : t('book.doneTitleInstant')}
            </Text>
            <View style={styles.tiles}>
              <View style={[styles.tileBox, { backgroundColor: theme.ink }]}>
                <Text style={[styles.tileSmall, { color: theme.inkMuted }]}>{whenDate ? new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric', month: 'long' }).format(whenDate) : t('book.instantCaption')}</Text>
                <Text style={[styles.tileBig, { color: theme.accent }]}>{whenDate ? timeFmt.format(whenDate) : `${durationMin}'`}</Text>
              </View>
              <View style={[styles.tileBox, { backgroundColor: 'rgba(255,255,255,0.55)' }]}>
                <Text style={[styles.tileSmall, { color: theme.onAccent }]}>{[placeLabel(chosen), `${durationMin} min`].filter(Boolean).join(' · ')}</Text>
                <Text style={[styles.tileBig, { color: theme.onAccent }]}>{payment ? formatEuro(payment.amount_cents, i18n.language) : ''}</Text>
              </View>
            </View>
          </View>
          <View style={[styles.doneCard, { backgroundColor: theme.surface }]}>
            <Pressable accessibilityRole="button" onPress={() => router.replace('/bookings')} style={styles.doneRow}>
              <Emoji name="calendar" size={32} />
              <Text style={[styles.doneRowText, { color: theme.text }]}>{t('book.doneAgenda')}</Text>
              <Ionicons name="chevron-forward" size={18} color={theme.muted} />
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => router.replace(`/chat/${service.seller_id}`)} style={[styles.doneRow, { borderTopWidth: 1, borderTopColor: theme.fill }]}>
              <Emoji name="speech_balloon" size={32} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.doneRowText, { color: theme.text }]}>{t('book.doneWrite', { name: firstName })}</Text>
                <Text style={[styles.doneRowSub, { color: theme.muted }]}>{t('book.doneWriteSub')}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.muted} />
            </Pressable>
          </View>
          <Text style={[styles.doneNote, { color: theme.muted }]}>{t('book.doneNote')}</Text>
          <View style={styles.doneButtons}>
            <Pressable accessibilityRole="button" onPress={() => router.replace('/services')} style={[styles.doneBtn, { backgroundColor: theme.surface }]}>
              <Text style={[styles.doneBtnText, { color: theme.text }]}>{t('book.doneExplore')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => router.replace('/bookings')} style={[styles.doneBtn, { backgroundColor: theme.ink }]}>
              <Text style={[styles.doneBtnText, { color: '#FFFFFF' }]}>{t('book.doneSession')}</Text>
            </Pressable>
          </View>
        </View>
      </Screen>
    );
  }

  if (payment) {
    const first: number | null = isInstant ? null : isPackage ? (pickedMs[0] ?? null) : chosenSlot ? new Date(chosenSlot.starts_at).getTime() : null;
    const withheld = payment.withholding_cents ?? 0;
    const feeCents = Math.max(0, payment.amount_cents + withheld - totalCents);
    const row = (label: string, value: string, strong?: boolean) => (
      <View style={[styles.sumRow, strong && { borderTopWidth: 1, borderTopColor: theme.fill }]}>
        <Text style={[strong ? styles.sumStrong : styles.sumText, { color: strong ? theme.text : theme.muted }]}>{label}</Text>
        <Text style={[strong ? styles.sumStrong : styles.sumText, { color: theme.text }]}>{value}</Text>
      </View>
    );
    return (
      <Screen>
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={() => setPayment(null)} style={[styles.backWhite, { backgroundColor: theme.surface }]}>
          <Ionicons name="chevron-back" size={22} color={theme.text} />
        </Pressable>
        <Text style={[styles.checkoutTitle, { color: theme.text }]}>{t('book.confirmTitle')}</Text>
        <View style={[styles.panel, { backgroundColor: theme.surface }]}>
          <View style={styles.sumHead}>
            <ProfileTap userId={service.seller_id} handle={seller?.handle}><Avatar name={sellerId.name || '?'} seed={service.seller_id} size={56} round={20} logo={sellerId.logo} path={sellerId.path} /></ProfileTap>
            <View style={styles.sumHeadText}>
              <Text numberOfLines={2} style={[styles.sumTitle, { color: theme.text }]}>{cleanTitle(service.title)}</Text>
              <Text numberOfLines={1} style={[styles.sumSub, { color: theme.muted }]}>{[t('book.withSeller', { name: sellerId.name }), placeLabel(chosen)].filter(Boolean).join(' · ')}</Text>
            </View>
          </View>
          <View style={styles.tiles}>
            <View style={[styles.tileBox, { backgroundColor: theme.accent }]}>
              <Text style={[styles.tileSmall, { color: theme.onAccent }]}>{first ? new Intl.DateTimeFormat(i18n.language, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(first)) : ''}</Text>
              <Text style={[styles.tileBig, { color: theme.onAccent }]}>{first ? timeFmt.format(new Date(first)) : t('book.instantCaption')}</Text>
            </View>
            <View style={[styles.tileBox, { backgroundColor: theme.bg }]}>
              <Text style={[styles.tileSmall, { color: theme.muted }]}>{t('book.durationLabel')}</Text>
              <Text style={[styles.tileBig, { color: theme.text }]}>{`${durationMin}'`}</Text>
            </View>
          </View>
          <View style={[styles.sumBox, { borderTopColor: theme.fill }]}>
            {row(isPackage ? t('book.packageShort', { count: sessions }) : t('book.session'), formatEuro(priceCents, i18n.language))}
            {extraCents > 0 ? row(t(chosen === 'domicilio' ? 'book.travelRow' : 'book.spaceRow'), formatEuro(extraCents * (isPackage ? sessions : 1), i18n.language)) : null}
            {withheld > 0 ? row(t('business.withholdingRow'), `−${formatEuro(withheld, i18n.language)}`) : null}
            {feeCents > 0 ? row(t('book.feeRow'), formatEuro(feeCents, i18n.language)) : null}
            {row(t('book.totalRow'), formatEuro(payment.amount_cents, i18n.language), true)}
          </View>
        </View>
        {business.asBusiness ? (
          <View style={styles.billed}>
            <Pressable accessibilityRole="button" onPress={() => setPayment(null)} style={[styles.billedRow, { backgroundColor: theme.ink }]}>
              <Ionicons name="business-outline" size={20} color={theme.accent} />
              <Text numberOfLines={1} style={[styles.billedName, { color: theme.inkOn }]}>{t('business.billedTo', { name: business.profiles.societa!.billing_name })}</Text>
              <Text style={[styles.billedChange, { color: theme.accent }]}>{t('business.change')}</Text>
            </Pressable>
            {withheld > 0 ? <Text style={[styles.noteText, { color: theme.muted }]}>{t('business.note', { date: dueDay })}</Text> : null}
          </View>
        ) : null}
        <View style={[styles.panel, { backgroundColor: theme.surface, padding: 12 }]}>
          <PaymentForm clientSecret={payment.client_secret} stripeAccount={payment.stripe_account} onPaid={() => setPaid(true)} onFailed={() => setDeclined(true)} />
        </View>
        <View style={styles.note}>
          <Emoji name="raising_hands" size={24} />
          <Text style={[styles.noteText, { color: theme.muted }]}>{t('book.noteCancel')}</Text>
        </View>
        <TierLines tiers={tiers} />
        <SheetModal  visible={declined} onRequestClose={() => setDeclined(false)}>
          <View style={[styles.scrim]}>
            <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
              <View style={[styles.grabber, { backgroundColor: theme.fill }]} />
              <View style={[styles.alertIcon, { backgroundColor: '#FEE4E2' }]}>
                <Ionicons name="card-outline" size={30} color={theme.danger} />
              </View>
              <Text style={[styles.sheetTitle, { color: theme.text }]}>{t('book.declinedTitle')}</Text>
              <Text style={[styles.sheetBody, { color: theme.muted }]}>{t('book.declinedBody')}</Text>
              <View style={[styles.holdNote, { backgroundColor: theme.bg }]}>
                <Emoji name="stopwatch" size={22} />
                <Text style={[styles.holdText, { color: theme.text }]}>{t('book.declinedHold')}</Text>
              </View>
              <Pressable accessibilityRole="button" onPress={() => setDeclined(false)} style={[styles.sheetBtn, { backgroundColor: theme.ink }]}>
                <Text style={[styles.sheetBtnText, { color: '#FFFFFF' }]}>{t('book.declinedOther')}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setDeclined(false)} style={[styles.sheetBtn, styles.sheetBtnSmall, { backgroundColor: theme.bg }]}>
                <Text style={[styles.sheetBtnText, { color: theme.text, fontSize: 15 }]}>{t('book.declinedRetry')}</Text>
              </Pressable>
            </View>
          </View>
        </SheetModal>
      </Screen>
    );
  }

  return (
    <Screen
      bare
      footer={
        <ActionBar
          label={formatEuro(totalCents - withheldCents, i18n.language)}
          oldLabel={discountPct ? formatEuro(baseCents + extraCents * (isPackage ? sessions : 1), i18n.language) : undefined}
          badge={discountPct ? `−${discountPct}%` : undefined}
          caption={caption}
          actionTitle={t('book.reserve')}
          onAction={go}
          loading={starting}
          disabled={!ready}
        />
      }>
      <ServiceHero
        color={pastelFor(service.id)}
        emoji={emoji}
        title={service.title}
        sellerId={service.seller_id}
        sellerName={sellerId.name}
        sellerPath={seller?.avatar_path}
        rating={rating ? Number(rating) : null}
        tag={tag}
        onBack={goBack}
        backLabel={t('common.back')}
        imagePath={heroImage?.path}
        imageBucket={heroImage?.bucket}
      />
      <View style={styles.body}>
        {(link ?? offer)?.message ? <Body muted>{(link ?? offer)?.message}</Body> : null}

        {service.description ? <Text style={[styles.desc, { color: theme.text }]}>{service.description}</Text> : null}
        {service.includes.length > 0 ? (
          <View style={styles.pills}>
            {service.includes.map((line) => (
              <View key={line} style={[styles.includePill, { backgroundColor: theme.surface }]}>
                <Emoji name="sparkles" size={20} />
                <Text style={[styles.includeText, { color: theme.text }]}>{line}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {places.length > 1 ? (
          <>
            <Text style={[styles.h2, { color: theme.text }]}>{t('book.where')}</Text>
            <View style={styles.pills}>
              {places.map((p) => (
                <Pressable key={p} accessibilityRole="button" accessibilityState={{ selected: chosen === p }} onPress={() => setPlace(p)} style={[styles.placePill, { backgroundColor: chosen === p ? theme.ink : theme.surface }]}>
                  <Text numberOfLines={1} style={[styles.includeText, { color: chosen === p ? theme.inkOn : theme.text }]}>{placeLabel(p)}</Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}
        {chosen === 'sede' || chosen === 'domicilio' ? (
          <PlaceCard
            place={chosen === 'sede' ? servicePlaces.place : null}
            area={chosen === 'domicilio' ? servicePlaces.area : null}
            serviceLabel={timed ? t('placeCard.perHour', { amount: formatEuro(service.price_cents, i18n.language) }) : formatEuro(isPackage ? service.price_cents : priceCents, i18n.language)}
            feeCents={extraCents}
            perSession={isPackage}
          />
        ) : null}
        {chosen === 'domicilio' ? (
          <>
            <Text style={[styles.addrTitle, { color: theme.text }]}>{t('book.address')}</Text>
            <AddressFields value={address} onChange={setAddress} />
            {addrComplete ? (
              <View style={[styles.areaBox, areaOk ? { backgroundColor: theme.accent, borderColor: theme.ink } : areaState === 'checking' ? { backgroundColor: theme.surface, borderColor: 'transparent' } : { backgroundColor: '#FCEBEB', borderColor: '#A32D2D' }]}>
                <Text style={[styles.areaText, { color: areaOk ? theme.onAccent : areaState === 'checking' ? theme.muted : '#791F1F' }]}>{areaMessage}</Text>
              </View>
            ) : (
              <Text style={[styles.areaHint, { color: theme.muted }]}>{t('book.addressHint')}</Text>
            )}
          </>
        ) : null}

        {isInstant ? (
          <>
            {stepper}
            {fitsInstant ? <Body muted>{t('book.instantHint', { minutes: durationMin })}</Body> : <ErrorText>{t('book.errors.not_enough_time')}</ErrorText>}
            <Button title={t('book.pickDateInstead')} variant="ghost" onPress={() => setInstant(false)} />
          </>
        ) : (
          <>
            {canInstant ? (
              <View style={[styles.amount, { backgroundColor: theme.surface }]}>
                <Text style={[styles.amountLabel, { color: theme.muted }]}>{t('book.instantOffer', { name: shortName(sellerId.name, sellerId.logo) })}</Text>
                <Button title={t('book.bookNow')} variant="accent" onPress={() => setInstant(true)} />
              </View>
            ) : null}
            {stepper}
            <Text style={[styles.h2, { color: theme.text }]}>{isPackage ? t('book.pickSlots', { picked: picked.length, count: sessions }) : t('book.when')}</Text>
            {slots.length === 0 ? <Body muted>{t('book.noSlots')}</Body> : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}>
              {strip.map((d) => {
                const k = dayKey(d);
                const has = byDay.has(k);
                const on = k === activeDay;
                return (
                  <Pressable
                    key={k}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on, disabled: !has }}
                    disabled={!has}
                    onPress={() => { setDay(k); setBand(null); }}
                    style={[styles.dayTile, has ? { backgroundColor: on ? theme.ink : theme.surface, borderColor: on ? theme.ink : 'transparent' } : styles.dayOff]}>
                    <Text style={[styles.dayName, { color: on ? theme.accent : has ? theme.text : '#9A9A94' }]}>{weekday.format(d)}</Text>
                    <Text style={[styles.dayNum, { color: on ? theme.accent : has ? theme.text : '#9A9A94' }]}>{d.getDate()}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            {bandsOfDay.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.bands}>
                {bandsOfDay.map((bd, i) => {
                  const on = i === activeBand;
                  return (
                    <Pressable key={bd.from} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setBand(i)} style={[styles.band, bandsOfDay.length > 2 ? styles.bandFixed : styles.bandFlex, { backgroundColor: on ? theme.accent : theme.surface, borderColor: on ? theme.ink : 'transparent' }]}>
                      <Text style={[styles.bandText, { color: on ? theme.onAccent : theme.text }]}>{`${bd.from} – ${bd.from + BAND_HOURS}`}</Text>
                      <Text style={[styles.bandCount, { color: on ? theme.onAccent : theme.muted }]}>{t('book.bandFree', { count: bd.slots.length })}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}
            <View style={styles.times}>
              {daySlots.map((slot) => {
                const on = isPackage ? picked.includes(slot.starts_at) : slot.id === slotId;
                return (
                  <View key={slot.id} style={styles.timeCell}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      onPress={() => (isPackage ? togglePicked(slot.starts_at) : setSlotId(slot.id))}
                      style={[styles.time, { backgroundColor: on ? theme.accent : theme.surface, borderColor: on ? theme.ink : 'transparent' }]}>
                      <Text style={[styles.timeText, { color: on ? theme.onAccent : theme.text }]}>{timeFmt.format(new Date(slot.starts_at))}</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </>
        )}

        <BusinessRow business={business} note={withheldCents > 0 ? `${t('business.withholdingRow')}: −${formatEuro(withheldCents, i18n.language)}. ${t('business.note', { date: dueDay })}` : null} />

        <Text style={[styles.h2, { color: theme.text }]}>{t('policy.cancelRules')}</Text>
        <View style={[styles.cancel, { backgroundColor: theme.surface }]}>
          <TierLines tiers={tiers} />
        </View>
        {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  addrTitle: { fontFamily: fonts.semibold, fontSize: 15, marginTop: 6, marginBottom: 6 },
  areaBox: { borderWidth: 2, borderRadius: 16, padding: 12, marginBottom: 8 },
  areaText: { fontFamily: fonts.medium, fontSize: 14 },
  areaHint: { fontFamily: fonts.regular, fontSize: 13, marginBottom: 8 },
  amount: { borderRadius: 28, padding: 16, gap: 8 },
  amountLabel: { fontFamily: fonts.semibold, fontSize: 13 },
  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  amountBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  amountBtnText: { fontFamily: fonts.regular, fontSize: 22 },
  amountBig: { fontFamily: fonts.semibold, fontSize: 34, letterSpacing: -1.3 },
  amountNote: { fontFamily: fonts.regular, fontSize: 13, textAlign: 'center' },
  capNote: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 16, paddingVertical: 10, paddingHorizontal: 12 },
  capText: { flex: 1, fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  doneWrap: { flex: 1, padding: 8, paddingBottom: 16, gap: 12, maxWidth: 440, width: '100%', alignSelf: 'center' },
  donePanel: { borderRadius: 40, padding: 22, paddingTop: 56, gap: 20 },
  doneFaces: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  doneTitle: { fontFamily: fonts.semibold, fontSize: 44, lineHeight: 46, letterSpacing: -1.6 },
  doneCard: { borderRadius: 32, overflow: 'hidden' },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 16 },
  doneRowText: { flex: 1, fontFamily: fonts.semibold, fontSize: 17, letterSpacing: -0.2 },
  doneRowSub: { fontFamily: fonts.medium, fontSize: 13, marginTop: 2 },
  doneNote: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 19, textAlign: 'center', paddingHorizontal: 20 },
  doneButtons: { flexDirection: 'row', gap: 10 },
  doneBtn: { flex: 1, height: 58, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  doneBtnText: { fontFamily: fonts.semibold, fontSize: 16 },
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 40, borderTopRightRadius: 40, padding: 24, paddingBottom: 32, gap: 14, alignItems: 'stretch', maxWidth: 480, width: '100%', alignSelf: 'center' },
  grabber: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center', marginBottom: 6 },
  alertIcon: { width: 64, height: 64, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  sheetTitle: { fontFamily: fonts.semibold, fontSize: 28, lineHeight: 31, letterSpacing: -0.9 },
  sheetBody: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 22 },
  holdNote: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 20, padding: 14 },
  holdText: { flex: 1, fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  sheetBtn: { height: 58, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  sheetBtnSmall: { height: 52 },
  sheetBtnText: { fontFamily: fonts.semibold, fontSize: 16 },
  body: { paddingHorizontal: 16, paddingTop: 6, gap: 12 },
  desc: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 21, paddingHorizontal: 4 },
  h2: { fontFamily: fonts.semibold, fontSize: 22, letterSpacing: -0.45, marginTop: 4 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  includePill: { height: 34, paddingLeft: 6, paddingRight: 12, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', gap: 6 },
  includeText: { fontFamily: fonts.medium, fontSize: 14 },
  placePill: { height: 42, paddingHorizontal: 18, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  priceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: radius.card, paddingVertical: 14, paddingHorizontal: 18 },
  priceMain: { flexDirection: 'row', alignItems: 'baseline', gap: 10, flexShrink: 1 },
  priceOld: { fontFamily: fonts.medium, fontSize: 16, textDecorationLine: 'line-through' },
  priceNow: { fontFamily: fonts.semibold, fontSize: 22, letterSpacing: -0.5 },
  discount: { height: 32, paddingHorizontal: 12, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  discountText: { fontFamily: fonts.semibold, fontSize: 15 },
  days: { gap: 6 },
  dayTile: { width: 66, height: 70, borderRadius: radius.tile, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  dayOff: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#C9C8C2' },
  dayName: { fontFamily: fonts.medium, fontSize: 12 },
  dayNum: { fontFamily: fonts.semibold, fontSize: 22 },
  bands: { gap: 8, paddingBottom: 12, flexGrow: 1 },
  band: { minHeight: 52, borderRadius: 18, borderWidth: 2, alignItems: 'center', justifyContent: 'center', paddingVertical: 6 },
  bandFlex: { flex: 1 },
  bandFixed: { width: 118 },
  bandText: { fontFamily: fonts.semibold, fontSize: 15 },
  bandCount: { fontFamily: fonts.regular, fontSize: 12, marginTop: 1 },
  times: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -3 },
  timeCell: { width: '25%', padding: 3 },
  time: { height: 46, borderRadius: radius.pill, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  timeText: { fontFamily: fonts.semibold, fontSize: 16 },
  cancel: { borderRadius: radius.card, padding: 16 },
  backWhite: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  checkoutTitle: { fontFamily: fonts.semibold, fontSize: 36, lineHeight: 37, letterSpacing: -1.45, marginBottom: 14 },
  panel: { borderRadius: 32, padding: 16, gap: 14, marginBottom: 14 },
  sumHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sumHeadText: { flex: 1 },
  sumTitle: { fontFamily: fonts.semibold, fontSize: 17 },
  sumSub: { fontFamily: fonts.medium, fontSize: 14 },
  tiles: { flexDirection: 'row', gap: 8 },
  tileBox: { flex: 1, borderRadius: radius.tile, paddingVertical: 12, paddingHorizontal: 14 },
  tileSmall: { fontFamily: fonts.medium, fontSize: 12 },
  tileBig: { fontFamily: fonts.semibold, fontSize: 32, letterSpacing: -1.3 },
  sumBox: { borderTopWidth: 1 },
  sumRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10 },
  sumText: { fontFamily: fonts.medium, fontSize: 15 },
  sumStrong: { fontFamily: fonts.semibold, fontSize: 17 },
  billed: { gap: 8, marginBottom: 14 },
  billedRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 22, padding: 14 },
  billedName: { flex: 1, fontFamily: fonts.semibold, fontSize: 14 },
  billedChange: { fontFamily: fonts.semibold, fontSize: 13 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 6, marginBottom: 8 },
  noteText: { flex: 1, fontFamily: fonts.medium, fontSize: 14 },
});
