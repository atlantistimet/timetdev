import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/Pressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { shortName } from '@/lib/identity';
import { Avatar } from '@/components/Avatar';
import { ProfileTap } from '@/components/ProfileTap';
import { CancelSheet } from '@/components/BookingSheets';
import { InterruptionRequestSheet } from '@/components/InterruptionRequestSheet';
import { InterruptSheet } from '@/components/InterruptSheet';
import { CheckinSection } from '@/components/CheckinSection';
import { FiscalDocRows } from '@/components/FiscalDocRows';
import { Group, GroupRow, Section } from '@/components/settings';
import { PaymentForm } from '@/components/PaymentForm';
import { StaticMap } from '@/components/StaticMap';
import { WithholdingCard } from '@/components/WithholdingCard';
import { ReviewForm } from '@/components/ReviewForm';
import { Body, Button, Card, Chip, ChipRow, ErrorText, LoadingView, Screen, Spacer, TextField, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { formatEuro } from '@/lib/booking';
import { isInProgress } from '@/lib/checkin';
import { type CancelPreview } from '@/lib/cancel-policy';
import { fonts, pastelFor, useTheme } from '@/theme';
import { parseEuroToCents } from '@/lib/my-services';
import { stars } from '@/lib/reviews';
import { createTipPayment, loadPendingInterruption, loadSession, printSummary, requestInvoice, type InterruptionRequest, type SessionDetail } from '@/lib/sessions';

const TIPS = [200, 500, 1000];

export default function SessionScreen() {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const me = session?.user.id ?? '';
  const { id } = useLocalSearchParams<{ id: string }>();
  const [data, setData] = useState<SessionDetail | null | 'missing'>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [invoiceKind, setInvoiceKind] = useState<'receipt' | 'invoice'>('receipt');
  const [details, setDetails] = useState('');
  const [showRequest, setShowRequest] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [showTip, setShowTip] = useState(false);
  const [tipChoice, setTipChoice] = useState<number | 'custom'>(500);
  const [customTip, setCustomTip] = useState('');
  const [tipPayment, setTipPayment] = useState<{ client_secret: string; stripe_account: string; amount_cents: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [showCancel, setShowCancel] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [cancelled, setCancelled] = useState<CancelPreview | null>(null);
  const [showInterrupt, setShowInterrupt] = useState(false);
  const [incomingStop, setIncomingStop] = useState<InterruptionRequest | null>(null);
  const theme = useTheme();

  useEffect(() => {
    if (!id) return;
    let alive = true;
    (async () => {
      const s = await loadSession(id);
      if (alive) {
        setData(s ?? 'missing');
        setNowMs(Date.now());
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, reloadKey]);

  // Il check-in apre e chiude a orari precisi, e "in corso" conta i minuti: l'ora corrente si aggiorna da sola.
  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 20_000);
    return () => clearInterval(tick);
  }, []);

  // se l'altra persona chiede di interrompere la sessione, la scheda compare entro pochi secondi (vale 60 secondi)
  useEffect(() => {
    if (!id || !me) return;
    let alive = true;
    const look = () => void loadPendingInterruption(id).then((r) => alive && r && r.requested_by !== me && setIncomingStop((cur) => (cur?.id === r.id ? cur : r)));
    look();
    const poll = setInterval(look, 3000);
    return () => {
      alive = false;
      clearInterval(poll);
    };
  }, [id, me]);

  if (!data) return <LoadingView />;
  if (data === 'missing') {
    return (
      <Screen>
        <Title>{t('session.notFound')}</Title>
        <Spacer />
        <Button title={t('common.back')} variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/bookings'))} />
      </Screen>
    );
  }

  const s = data;
  const isClient = s.client_id === me;
  const fmt = (cents: number) => formatEuro(cents, i18n.language);
  const when = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'full', timeStyle: 'short' }).format(new Date(s.starts_at));
  const minutes = Math.round((new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()) / 60_000);
  const paidByClient = s.price_cents + s.extra_cents + s.client_fee_cents - s.withholdingCents;
  const sellerNet = s.price_cents + s.extra_cents - s.seller_fee_cents;
  const placeText = t(`bookings.place.${s.place}`) + (s.place === 'domicilio' && s.client_address ? ` · ${s.client_address}` : '');
  const openPerson = (handle: string | null) => handle && router.push({ pathname: '/[handle]', params: { handle } });

  const summaryLines = () => [
    `${t('session.service')}: ${s.service_title}`,
    ...(s.description ? [`${t('session.description')}: ${s.description}`] : []),
    `${t('session.when')}: ${when}`,
    `${t('session.duration')}: ${minutes} min`,
    `${t('session.where')}: ${placeText}`,
    `${t('session.seller')}: ${s.seller.full_name}`,
    `${t('session.client')}: ${s.client.full_name}`,
    `${t('session.status')}: ${t(`bookings.status.${s.status}`)}`,
    isClient
      ? `${t('session.amountPaid')}: ${s.paid ? fmt(paidByClient) : t('session.notPaid')}`
      : `${t('session.sellerNet')}: ${fmt(sellerNet - s.withholdingCents)}`,
    ...(s.refund_cents > 0 ? [`${t('session.refunded')}: ${fmt(s.refund_cents)}`] : []),
    `ID: ${s.id}`,
  ];

  const sendRequest = async () => {
    setBusy(true);
    setErrorKey(null);
    const failure = await requestInvoice(s.id, me, invoiceKind, details);
    setBusy(false);
    if (failure) return setErrorKey(failure);
    setShowRequest(false);
    setNote(t('session.requestSent'));
    setReloadKey((k) => k + 1);
  };

  const startTip = async () => {
    const cents = tipChoice === 'custom' ? parseEuroToCents(customTip) : tipChoice;
    if (!cents || cents < 100 || cents > 20000) return setErrorKey('session.tipErrors.bad_amount');
    setBusy(true);
    setErrorKey(null);
    const r = await createTipPayment(s.id, cents);
    setBusy(false);
    if (r.payment) setTipPayment(r.payment);
    else setErrorKey(r.errorKey);
  };

  const canTip = isClient && s.status === 'completed' && !s.tipsDisabled;
  const canReview = isClient && s.status === 'completed' && !s.review;

  const other = isClient ? { id: s.seller_id, ...s.seller } : { id: s.client_id, ...s.client };
  const first = shortName(other.full_name, !!other.logo);
  const startD = new Date(s.starts_at);
  const canCancel = s.status === 'confirmed' && new Date(s.ends_at).getTime() > nowMs;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/bookings'));
  const tile = (small: string, big: string) => (
    <View style={styles.tile}>
      <Text style={[styles.tileSmall, { color: theme.ink }]}>{small}</Text>
      <Text style={[styles.tileBig, { color: theme.ink }]}>{big}</Text>
    </View>
  );
  const line = (label: string, value: string, strong?: boolean) => (
    <View key={label} style={styles.line}>
      <Text style={[styles.lineText, { color: strong ? theme.text : theme.muted, fontFamily: strong ? fonts.semibold : fonts.regular }]}>{label}</Text>
      <Text style={[styles.lineText, { color: theme.text, fontFamily: strong ? fonts.semibold : fonts.regular }]}>{value}</Text>
    </View>
  );

  if (cancelled) {
    return (
      <Screen bare>
        <View style={styles.doneWrap}>
          <View style={[styles.donePanel, { backgroundColor: theme.surface }]}>
            <View style={[styles.okIcon, { backgroundColor: theme.successSoft }]}>
              <Ionicons name="checkmark" size={32} color={theme.success} />
            </View>
            <Text style={[styles.doneTitle, { color: theme.text }]}>{t('bookings.cancelledTitle')}</Text>
            <Text style={[styles.doneBody, { color: theme.muted }]}>{t('bookings.cancelledBody', { name: first })}</Text>
            {cancelled.paid && cancelled.refund_cents > 0 ? (
              <View style={[styles.refundBox, { backgroundColor: theme.accent }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.refundTitle, { color: theme.onAccent }]}>{t('bookings.refundComing')}</Text>
                  <Text style={[styles.refundSub, { color: theme.onAccent }]}>{t('bookings.refundSub')}</Text>
                </View>
                <Text style={[styles.refundBig, { color: theme.onAccent }]}>{fmt(cancelled.refund_cents)}</Text>
              </View>
            ) : null}
          </View>
          {isClient && s.service_id ? (
            <View style={[styles.moveCard, { backgroundColor: theme.surface }]}>
              <ProfileTap userId={other.id} handle={other.handle}><Avatar name={other.full_name} seed={other.id} size={48} logo={!!other.logo} path={other.avatar_path} /></ProfileTap>
              <View style={{ flex: 1 }}>
                <Text style={[styles.moveTitle, { color: theme.text }]}>{t('bookings.moveTitle')}</Text>
                <Text style={[styles.moveSub, { color: theme.muted }]}>{t('bookings.moveSub', { name: first })}</Text>
              </View>
              <Pressable accessibilityRole="button" onPress={() => router.replace({ pathname: '/book', params: { serviceId: s.service_id ?? '' } })} style={[styles.moveBtn, { backgroundColor: theme.ink }]}>
                <Text style={styles.moveBtnText}>{t('bookings.moveCta')}</Text>
              </Pressable>
            </View>
          ) : null}
          {isClient && s.status !== 'cancelled' ? (
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/support', params: { kind: 'session', refType: 'booking', refId: s.id } })} style={[styles.backBtn, { backgroundColor: theme.surface }]}>
              <Text style={[styles.backBtnText, { color: theme.text }]}>{t('safety.support.reportProblem')}</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" onPress={() => router.replace('/bookings')} style={[styles.backBtn, { backgroundColor: theme.surface }]}>
            <Text style={[styles.backBtnText, { color: theme.text }]}>{t('bookings.backAgenda')}</Text>
          </Pressable>
        </View>
      </Screen>
    );
  }

  const inProgress = isInProgress(s, nowMs);
  const sinceMin = s.checked_in_at ? Math.max(0, Math.floor((nowMs - new Date(s.checked_in_at).getTime()) / 60_000)) : 0;
  const totalMs = new Date(s.ends_at).getTime() - new Date(s.checked_in_at ?? s.starts_at).getTime();
  const progress = s.checked_in_at && totalMs > 0 ? Math.min(1, Math.max(0, (nowMs - new Date(s.checked_in_at).getTime()) / totalMs)) : 0;
  const hhmm = (iso: string) => new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  const row = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, sub?: string) => <GroupRow key={label} icon={icon} label={label} sub={sub} onPress={onPress} />;
  const payRows: ReactNode[] = isClient
    ? [
        line(t('book.session'), fmt(s.price_cents)),
        s.extra_cents > 0 ? line(t('book.spaceRow'), fmt(s.extra_cents)) : null,
        s.withholdingCents > 0 ? line(t('business.withholdingRow'), `−${fmt(s.withholdingCents)}`) : null,
        line(t('book.feeRow'), fmt(s.client_fee_cents)),
        line(s.paid ? t('session.amountPaid') : t('session.notPaid'), fmt(paidByClient), true),
      ]
    : [
        line(t('book.session'), fmt(s.price_cents + s.extra_cents)),
        line(t('book.feeRow'), `−${fmt(s.seller_fee_cents)}`),
        s.withholdingCents > 0 ? line(t('business.withheldByClient'), `−${fmt(s.withholdingCents)}`) : null,
        line(t('session.sellerNet'), fmt(sellerNet - s.withholdingCents), true),
      ];
  if (s.refund_cents > 0) payRows.push(line(t('session.refunded'), fmt(s.refund_cents)));
  if (s.tipsCents > 0) payRows.push(line(t(isClient ? 'session.tipSent' : 'session.tipReceived', { amount: '' }).replace(/[:\s]+$/, ''), fmt(s.tipsCents)));
  // dopo il check-in annulla solo il venditore, con rimborso totale (cancel-booking)
  const actions: ReactNode[] = [
    row('chatbubble-ellipses-outline', t('checkin.writeTo', { name: first }), () => router.push({ pathname: '/chat/[userId]', params: { userId: other.id } })),
    row('alert-circle-outline', t('safety.support.reportProblem'), () => router.push({ pathname: '/support', params: { kind: 'session', refType: 'booking', refId: s.id } })),
    ...(inProgress
      ? !isClient && canCancel
        ? [row('close', t('checkin.cancelRefund'), () => setShowCancel(true), t('checkin.cancelRefundSub', { name: first }))]
        : []
      : canCancel && isClient && !s.checked_in_at
        ? [row('close', t('bookings.cancel'), () => setShowCancel(true))]
        : []),
  ];

  return (
    <Screen bare>
      {inProgress && s.checked_in_at ? (
        <View style={[styles.hero, { backgroundColor: theme.ink }]}>
          <View style={styles.heroTop}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={back} style={[styles.heroBack, { backgroundColor: theme.inkSurface }]}>
              <Ionicons name="chevron-back" size={22} color={theme.inkOn} />
            </Pressable>
            <View style={[styles.statusTag, styles.liveTag, { backgroundColor: theme.accent }]}>
              <View style={[styles.liveDot, { backgroundColor: theme.onAccent }]} />
              <Text style={[styles.statusText, { color: theme.onAccent }]}>{t('checkin.inProgress')}</Text>
            </View>
          </View>
          <View style={{ gap: 2 }}>
            <Text style={[styles.liveLabel, { color: theme.inkMuted }]}>{t('checkin.inProgressSince')}</Text>
            <Text style={[styles.liveBig, { color: theme.accent }]}>{`${sinceMin}'`}</Text>
          </View>
          <View style={styles.liveWho}>
            <Pressable accessibilityRole="button" onPress={() => openPerson(other.handle)}>
              <Avatar name={other.full_name} seed={other.id} size={48} round={18} logo={!!other.logo} path={other.avatar_path} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text style={[styles.liveTitle, { color: theme.inkOn }]}>{s.service_title}</Text>
              <Text style={[styles.liveSub, { color: theme.inkSoft }]}>
                {t(s.checked_in_by === me ? 'checkin.youArrivedAt' : 'checkin.arrivedAt', { name: first, time: hhmm(s.checked_in_at), end: hhmm(s.ends_at) })}
              </Text>
            </View>
          </View>
          <View style={[styles.bar, { backgroundColor: theme.inkSurface2 }]}>
            <View style={[styles.barFill, { backgroundColor: theme.accent, width: `${Math.round(progress * 100)}%` }]} />
          </View>
        </View>
      ) : (
      <View style={[styles.hero, { backgroundColor: pastelFor(other.id) }]}>
        <View style={styles.heroTop}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={back} style={styles.heroBack}>
            <Ionicons name="chevron-back" size={22} color={theme.ink} />
          </Pressable>
          <View style={[styles.statusTag, { backgroundColor: theme.ink }]}>
            <Text style={styles.statusText}>{s.status === 'confirmed' && s.paid ? t('bookings.bookingStatus') : t(`bookings.status.${s.status}`)}</Text>
          </View>
        </View>
        <View style={styles.heroMid}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[styles.heroTitle, { color: theme.ink }]}>{s.service_title}</Text>
            <Text style={[styles.heroSub, { color: theme.ink }]}>
              {s.packagePosition ? `${t('session.packageOf', { index: s.packagePosition.index, total: s.packagePosition.total })} · ` : ''}
              {t('bookings.withShort', { name: other.full_name })}
            </Text>
          </View>
          <Pressable accessibilityRole="button" onPress={() => openPerson(other.handle)}>
            <Avatar name={other.full_name} seed={other.id} size={72} round={26} logo={!!other.logo} path={other.avatar_path} />
          </Pressable>
        </View>
        <View style={styles.tiles}>
          {tile(new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric' }).format(startD), new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }).format(startD))}
          {tile(t('book.durationLabel'), `${minutes}'`)}
          {tile(t('session.where'), t(`bookings.placeShort.${s.place}`))}
        </View>
      </View>
      )}
      <View style={styles.body}>
        <CheckinSection
          booking={s}
          paid={s.paid}
          me={me}
          nowMs={nowMs}
          other={other}
          placeLabel={t(`bookings.placeShort.${s.place}`)}
          onChanged={() => setReloadKey((k) => k + 1)}
        />
        {inProgress && s.paid && s.place !== 'online' ? (
          <Pressable accessibilityRole="button" onPress={() => setShowInterrupt(true)} style={styles.stopBtn}>
            <Text style={styles.stopBtnText}>{t('session.interrupt.buttonInPerson')}</Text>
          </Pressable>
        ) : null}
        {s.description && !inProgress ? <Text style={[styles.desc, { color: theme.muted }]}>{s.description}</Text> : null}
        {s.place === 'domicilio' && s.client_address ? <Text style={[styles.desc, { color: theme.muted }]}>{s.client_address}</Text> : null}
        {s.place === 'sede' && s.paid && s.place_info?.street ? (
          <Card>
            <View style={styles.whereRow}>
              {s.place_info.lat != null && s.place_info.lng != null ? <StaticMap lat={s.place_info.lat} lng={s.place_info.lng} radiusM={40} width={84} height={84} radius={16} label={s.place_info.name} /> : null}
              <View style={styles.whereText}>
                <Text style={[styles.whereLabel, { color: theme.muted }]}>{s.place_info.name}</Text>
                <Text style={[styles.whereAddress, { color: theme.text }]}>{[`${s.place_info.street}${s.place_info.number ? ` ${s.place_info.number}` : ''}`, [s.place_info.postal_code, s.place_info.city, s.place_info.province ? `(${s.place_info.province})` : null].filter(Boolean).join(' ')].join(', ')}</Text>
              </View>
            </View>
          </Card>
        ) : null}
        {s.place === 'online' && s.status === 'confirmed' && s.paid && nowMs > 0 && nowMs <= new Date(s.ends_at).getTime() ? (
          nowMs >= startD.getTime() - 10 * 60_000 ? (
            <Button title={t('session.joinRoom')} onPress={() => router.push({ pathname: '/room/[id]', params: { id: s.id } })} />
          ) : (
            <Body muted>{t('session.joinRoomHint')}</Body>
          )
        ) : null}
        <Section label={t('session.paymentSection')}>
          <Group>{payRows}</Group>
        </Section>
        {actions.length > 0 ? (
          <Section label={t('session.actionsSection')}>
            <Group>{actions}</Group>
          </Section>
        ) : null}
      {s.review ? (
        <Section label={t('session.reviewSection')}>
        <Card>
          <Body muted>{t('session.rating')}</Body>
          <Body>{stars(s.review.rating)}</Body>
          {s.review.body ? <Body muted>{s.review.body}</Body> : null}
        </Card>
        </Section>
      ) : null}
      {canReview ? (
        <Section label={t('session.reviewSection')}>
        <Card>
          <ReviewForm bookingId={s.id} authorId={me} sellerId={s.seller_id} onDone={() => setReloadKey((k) => k + 1)} />
        </Card>
        </Section>
      ) : null}

      {s.paid ? <WithholdingCard bookingId={s.id} packageId={s.package_id} /> : null}
      {s.paid ? <FiscalDocRows bookingId={s.id} packageId={s.package_id} /> : null}

      {note ? <Body muted>{note}</Body> : null}
      {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}

      <View style={styles.more}>
      <Button title={t('session.print')} variant="ghost" onPress={() => void printSummary(t('session.summaryTitle'), summaryLines())} />

      {isClient ? (
        <>
          {s.requests.length > 0 ? (
            <Body muted>{s.requests.map((r) => `${t(`session.kind.${r.kind}`)}: ${t(`session.requestStatus.${r.status}`)}`).join(' · ')}</Body>
          ) : null}
          {showRequest ? (
            <Card>
              <ChipRow>
                <Chip label={t('session.kind.receipt')} selected={invoiceKind === 'receipt'} onPress={() => setInvoiceKind('receipt')} />
                <Chip label={t('session.kind.invoice')} selected={invoiceKind === 'invoice'} onPress={() => setInvoiceKind('invoice')} />
              </ChipRow>
              <TextField label={t('session.requestDetails')} value={details} onChangeText={setDetails} multiline maxLength={1000} hint={t('session.requestHint')} />
              <Button title={t('session.sendRequest')} onPress={() => void sendRequest()} loading={busy} />
            </Card>
          ) : (
            <Button title={t('session.requestInvoice')} variant="ghost" onPress={() => setShowRequest(true)} />
          )}
        </>
      ) : null}

      {canTip ? (
        <>
          {tipPayment ? (
            <Card>
              <Body>{t('session.tipPay', { amount: fmt(tipPayment.amount_cents) })}</Body>
              <PaymentForm
                clientSecret={tipPayment.client_secret}
                stripeAccount={tipPayment.stripe_account}
                onPaid={() => {
                  setTipPayment(null);
                  setShowTip(false);
                  setNote(t('session.tipThanks'));
                  setReloadKey((k) => k + 1);
                }}
              />
            </Card>
          ) : showTip ? (
            <Card>
              <Body>{t('session.tipChoose')}</Body>
              <ChipRow>
                {TIPS.map((c) => (
                  <Chip key={c} label={fmt(c)} selected={tipChoice === c} onPress={() => setTipChoice(c)} />
                ))}
                <Chip label={t('session.tipOther')} selected={tipChoice === 'custom'} onPress={() => setTipChoice('custom')} />
              </ChipRow>
              {tipChoice === 'custom' ? <TextField label={t('session.tipCustom')} value={customTip} onChangeText={setCustomTip} keyboardType="decimal-pad" hint={t('session.tipRange')} /> : null}
              <Body muted>{t('session.tipNoFee')}</Body>
                  <Button title={t('session.tipContinue')} onPress={() => void startTip()} loading={busy} />
            </Card>
          ) : (
            <Button title={t('session.addTip')} variant="ghost" onPress={() => setShowTip(true)} />
          )}
        </>
      ) : null}

      </View>
      </View>
      <InterruptSheet
        visible={showInterrupt}
        bookingId={s.id}
        role={isClient ? 'client' : 'seller'}
        otherName={first}
        inPerson
        onLeave={() => undefined}
        onClose={() => setShowInterrupt(false)}
        onInterrupted={() => setReloadKey((k) => k + 1)}
      />
      <InterruptionRequestSheet
        request={incomingStop}
        role={isClient ? 'client' : 'seller'}
        name={first}
        avatar={other.avatar_path}
        seed={other.id}
        onDone={(outcome) => {
          setIncomingStop(null);
          if (outcome === 'accepted') setReloadKey((k) => k + 1);
        }}
      />
      {showCancel ? (
        <CancelSheet
          who={{ id: s.id, title: s.service_title, startsAt: s.starts_at, otherName: other.full_name, otherAvatar: other.avatar_path, otherSeed: other.id }}
          serviceId={s.service_id}
          sellerId={s.seller_id}
          paidCents={s.paid ? paidByClient : 0}
          onClose={() => setShowCancel(false)}
          onCancelled={(r) => {
            setShowCancel(false);
            setCancelled(r);
          }}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  // stesso rosso del tasto con la cornetta barrata della stanza online
  stopBtn: { height: 56, borderRadius: 36, backgroundColor: '#D93A3F', alignItems: 'center', justifyContent: 'center' },
  stopBtnText: { color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 16 },
  whereRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  whereText: { flex: 1, minWidth: 0 },
  whereLabel: { fontFamily: fonts.medium, fontSize: 12 },
  whereAddress: { fontFamily: fonts.semibold, fontSize: 15, marginTop: 2 },
  hero: { margin: 8, padding: 18, paddingTop: 20, borderRadius: 40, gap: 22 },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroBack: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.6)', alignItems: 'center', justifyContent: 'center' },
  statusTag: { height: 32, paddingHorizontal: 12, borderRadius: 16, justifyContent: 'center' },
  statusText: { color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 13 },
  heroMid: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  heroTitle: { fontFamily: fonts.semibold, fontSize: 32, lineHeight: 32, letterSpacing: -1.4 },
  heroSub: { fontFamily: fonts.medium, fontSize: 14 },
  tiles: { flexDirection: 'row', gap: 6 },
  tile: { flex: 1, backgroundColor: 'rgba(255,255,255,0.65)', borderRadius: 20, paddingVertical: 10, paddingHorizontal: 12 },
  tileSmall: { fontFamily: fonts.medium, fontSize: 11 },
  tileBig: { fontFamily: fonts.semibold, fontSize: 22, letterSpacing: -0.7 },
  body: { paddingHorizontal: 16, gap: 22 },
  more: { gap: 8 },
  desc: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 21, paddingHorizontal: 4 },
  card: { borderRadius: 28, paddingVertical: 14, paddingHorizontal: 16, gap: 8 },
  line: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 13 },
  lineText: { fontSize: 15 },
  cancelRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cancelIcon: { width: 38, height: 38, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  cancelText: { flex: 1, fontFamily: fonts.medium, fontSize: 15 },
  rowSub: { fontFamily: fonts.regular, fontSize: 13 },
  liveTag: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  liveLabel: { fontFamily: fonts.medium, fontSize: 14 },
  liveBig: { fontFamily: fonts.semibold, fontSize: 96, lineHeight: 92, letterSpacing: -6, fontVariant: ['tabular-nums'] },
  liveWho: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  liveTitle: { fontFamily: fonts.semibold, fontSize: 17 },
  liveSub: { fontFamily: fonts.regular, fontSize: 14 },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4 },
  doneWrap: { flex: 1, padding: 8, paddingBottom: 24, gap: 10, maxWidth: 440, width: '100%', alignSelf: 'center' },
  donePanel: { borderRadius: 40, padding: 22, paddingTop: 56, gap: 22 },
  okIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  doneTitle: { fontFamily: fonts.semibold, fontSize: 38, lineHeight: 38, letterSpacing: -1.7 },
  doneBody: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 22 },
  refundBox: { borderRadius: 28, padding: 16, flexDirection: 'row', alignItems: 'flex-end' },
  refundTitle: { fontFamily: fonts.semibold, fontSize: 14 },
  refundSub: { fontFamily: fonts.medium, fontSize: 13 },
  refundBig: { fontFamily: fonts.semibold, fontSize: 40, letterSpacing: -2 },
  moveCard: { borderRadius: 32, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  moveTitle: { fontFamily: fonts.semibold, fontSize: 16 },
  moveSub: { fontFamily: fonts.regular, fontSize: 13 },
  moveBtn: { height: 42, paddingHorizontal: 16, borderRadius: 21, justifyContent: 'center' },
  moveBtnText: { color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 14 },
  backBtn: { height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  backBtnText: { fontFamily: fonts.semibold, fontSize: 16 },
});
