import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { Body, Card, Chip, ChipRow, ErrorText, LoadingView, Screen, SectionLabel, TextField, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { loadCategories, loadMyCategories, saveMyCategories, setAvailableNow, MAX_CATEGORIES, type Category } from '@/lib/explore';
import { loadMyPrivate } from '@/lib/my-private';
import { centsToEuroText } from '@/lib/my-services';
import { loadMyProfile, saveSellerProfile } from '@/lib/profile-edit';
import { fonts, useTheme } from '@/theme';

/** «Profilo venditore», dentro l'Area venditore: come ti presenti ai clienti, dove ricevi, categorie e «Disponibile ora». */
export default function SellerProfileScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [roleTitle, setRoleTitle] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [canTradeName, setCanTradeName] = useState(false);
  const [placeType, setPlaceType] = useState('');
  const [placeAddress, setPlaceAddress] = useState('');
  const [serviceArea, setServiceArea] = useState('');
  const [travelFee, setTravelFee] = useState('');
  const [spaceFee, setSpaceFee] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [until, setUntil] = useState<string | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    (async () => {
      const [p, cats, mine, priv] = await Promise.all([loadMyProfile(userId), loadCategories(i18n.language), loadMyCategories(userId), loadMyPrivate()]);
      if (!active) return;
      setCategories(cats);
      setPicked(mine);
      setUntil(p?.available_until ?? null);
      setCanTradeName(!!priv.data?.seller_subject && priv.data.seller_subject !== 'privato_occasionale');
      setNow(Date.now());
      if (p) {
        setRoleTitle(p.role_title ?? '');
        setTradeName(p.trade_name ?? '');
        setPlaceType(p.place_type ?? '');
        setPlaceAddress(p.place_address ?? '');
        setServiceArea(p.service_area ?? '');
        setTravelFee(p.travel_fee_cents ? centsToEuroText(p.travel_fee_cents) : '');
        setSpaceFee(p.space_fee_cents ? centsToEuroText(p.space_fee_cents) : '');
      }
      setReady(true);
    })();
    return () => {
      active = false;
    };
  }, [userId, i18n.language]);

  if (!ready) return <LoadingView />;

  const toggleCategory = (key: string) =>
    setPicked((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : cur.length >= MAX_CATEGORIES ? cur : [...cur, key]));

  const setAvailability = async (hours: number | null) => {
    if (!userId) return;
    const failure = await setAvailableNow(userId, hours);
    if (failure) setErrorKey(failure);
    else {
      const t0 = Date.now();
      setNow(t0);
      setUntil(hours ? new Date(t0 + hours * 3_600_000).toISOString() : null);
    }
  };
  const activeUntil = until && new Date(until).getTime() > now ? new Date(until).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) : null;

  const save = async () => {
    if (!userId) return;
    setSaving(true);
    setErrorKey(null);
    const failure =
      (await saveSellerProfile(userId, { roleTitle, tradeName: canTradeName ? tradeName : '', placeType, placeAddress, serviceArea, travelFee, spaceFee })) ?? (await saveMyCategories(userId, picked));
    setSaving(false);
    if (failure) setErrorKey(failure);
    else router.back();
  };

  return (
    <Screen
      back
      footer={
        <Pressable accessibilityRole="button" disabled={saving} onPress={() => void save()} style={[styles.save, { backgroundColor: theme.primary, opacity: saving ? 0.6 : 1 }]}>
          <Text style={[styles.saveText, { color: theme.onPrimary }]}>{saving ? t('common.loading') : t('policy.save')}</Text>
        </Pressable>
      }>
      <Title>{t('sellerProfile.title')}</Title>
      <View style={styles.gap} />
      <Card>
        <SectionLabel>{t('profileEdit.secIntro')}</SectionLabel>
        <View style={styles.sec} />
        {canTradeName ? <TextField label={t('profileEdit.tradeName')} value={tradeName} onChangeText={setTradeName} maxLength={80} hint={t('profileEdit.tradeNameHint')} /> : null}
        <TextField label={t('profileEdit.roleTitle')} value={roleTitle} onChangeText={setRoleTitle} maxLength={60} />
      </Card>
      <Card>
        <SectionLabel>{t('profileEdit.secPlace')}</SectionLabel>
        <View style={styles.sec} />
        <TextField label={t('profileEdit.placeType')} value={placeType} onChangeText={setPlaceType} maxLength={40} hint={t('profileEdit.placeTypeHint')} />
        <TextField label={t('profileEdit.placeAddress')} value={placeAddress} onChangeText={setPlaceAddress} maxLength={160} hint={t('profileEdit.placeAddressHint')} />
        <TextField label={t('profileEdit.serviceArea')} value={serviceArea} onChangeText={setServiceArea} maxLength={120} />
        <View style={styles.pair}>
          <View style={styles.half}><TextField label={t('profileEdit.spaceFee')} value={spaceFee} onChangeText={setSpaceFee} keyboardType="decimal-pad" placeholder="0" /></View>
          <View style={styles.half}><TextField label={t('profileEdit.travelFee')} value={travelFee} onChangeText={setTravelFee} keyboardType="decimal-pad" placeholder="0" /></View>
        </View>
        <Text style={[styles.hint, { color: theme.muted }]}>{t('profileEdit.feesHint')}</Text>
      </Card>
      <Card>
        <SectionLabel>{t('explore.categories')}</SectionLabel>
        <View style={styles.sec} />
        <ChipRow>
          {categories.map((c) => (
            <Chip key={c.key} label={c.name} selected={picked.includes(c.key)} onPress={() => toggleCategory(c.key)} />
          ))}
        </ChipRow>
      </Card>
      <Card>
        <SectionLabel>{t('explore.availability')}</SectionLabel>
        <View style={styles.sec} />
        <Body muted>{activeUntil ? t('explore.activeUntil', { time: activeUntil }) : t('explore.availabilityHint')}</Body>
        <ChipRow>
          <Chip label={t('explore.hours1')} selected={false} onPress={() => void setAvailability(1)} />
          <Chip label={t('explore.hours2')} selected={false} onPress={() => void setAvailability(2)} />
          <Chip label={t('explore.hours4')} selected={false} onPress={() => void setAvailability(4)} />
          <Chip label={t('explore.off')} selected={!activeUntil} onPress={() => void setAvailability(null)} />
        </ChipRow>
      </Card>
      {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { height: 8 },
  sec: { height: 8 },
  pair: { flexDirection: 'row', gap: 8 },
  half: { flex: 1 },
  hint: { fontSize: 13, marginTop: -2, fontFamily: fonts.regular },
  save: { height: 56, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontFamily: fonts.semibold, fontSize: 17 },
});
