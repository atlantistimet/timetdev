import { useEffect, useState } from 'react';
import { Alert, Platform, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AddressFields } from '@/components/AddressFields';
import { Avatar } from '@/components/Avatar';
import { CityField } from '@/components/CityField';
import { Pressable } from '@/components/Pressable';
import { Segmented } from '@/components/Segmented';
import { Card, Chip, ChipRow, ErrorText, LoadingView, Screen, SectionLabel, TextField, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { loadCategories, loadMyCategories, saveMyCategories, MAX_CATEGORIES, type Category } from '@/lib/explore';
import { EMPTY_ADDRESS, type AddressValue, type CitySuggestion } from '@/lib/geo';
import { identityOf } from '@/lib/identity';
import { pickAndSetLogo, removeLogo } from '@/lib/media';
import { loadMyPrivate } from '@/lib/my-private';
import { centsToEuroText } from '@/lib/my-services';
import { loadMyProfile, saveSellerProfile } from '@/lib/profile-edit';
import { fonts, useTheme } from '@/theme';

type Choice = 'yes' | 'no';
const RADII = [3, 5, 10, 15, 20, 30, 50, 100];

/** «Profilo venditore», dentro l'Area venditore: utente, nome commerciale e logo, come appari, dove ricevi, ambito e categorie. */
export default function SellerProfileScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { session, profile } = useAuth();
  const userId = session?.user.id ?? null;
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [roleTitle, setRoleTitle] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [hasBusiness, setHasBusiness] = useState<Choice>('no');
  const [displayAs, setDisplayAs] = useState<'person' | 'business'>('person');
  const [canTradeName, setCanTradeName] = useState(false);
  const [logoPath, setLogoPath] = useState<string | null>(null);
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [placeType, setPlaceType] = useState('');
  const [receivesAtPlace, setReceivesAtPlace] = useState<Choice>('no');
  const [place, setPlace] = useState<AddressValue>(EMPTY_ADDRESS);
  const [homeVisits, setHomeVisits] = useState<Choice>('no');
  const [serviceCity, setServiceCity] = useState<CitySuggestion | null>(null);
  const [radiusKm, setRadiusKm] = useState<number | null>(null);
  const [travelFee, setTravelFee] = useState('');
  const [spaceFee, setSpaceFee] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    (async () => {
      const [p, cats, mine, priv] = await Promise.all([loadMyProfile(userId), loadCategories(i18n.language), loadMyCategories(userId), loadMyPrivate()]);
      if (!active) return;
      setCategories(cats);
      setPicked(mine);
      setCanTradeName(!!priv.data?.seller_subject && priv.data.seller_subject !== 'privato_occasionale');
      if (p) {
        setRoleTitle(p.role_title ?? '');
        setTradeName(p.trade_name ?? '');
        setHasBusiness(p.trade_name ? 'yes' : 'no');
        setDisplayAs(p.trade_name ? p.display_as : 'person');
        setLogoPath(p.logo_path);
        setAvatarPath(p.avatar_path);
        setPlaceType(p.place_type ?? '');
        setReceivesAtPlace(p.receives_at_place ? 'yes' : 'no');
        setPlace({ street: p.place_street ?? '', number: p.place_number ?? '', postal_code: p.place_postal_code ?? '', city: p.place_city ?? '', province: p.place_province ?? '' });
        setHomeVisits(p.does_home_visits ? 'yes' : 'no');
        setServiceCity(p.service_city && p.service_lat !== null && p.service_lng !== null ? { city: p.service_city, province: p.service_province ?? '', label: `${p.service_city}${p.service_province ? ` (${p.service_province})` : ''}`, lat: p.service_lat, lng: p.service_lng } : null);
        setRadiusKm(p.service_radius_km);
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

  const setLogo = async (source: 'camera' | 'library') => {
    if (!userId) return;
    setErrorKey(null);
    const r = await pickAndSetLogo(userId, logoPath, source);
    if (r.errorKey) setErrorKey(r.errorKey);
    else if (r.path) setLogoPath(r.path);
  };
  const clearLogo = async () => {
    if (!userId || !logoPath) return;
    const failure = await removeLogo(userId, logoPath);
    if (failure) setErrorKey(failure);
    else setLogoPath(null);
  };
  // l'icona sul logo apre la scelta: scattare, scegliere dal rullino, (se c'è) togliere il logo
  const changeLogo = () => {
    if (Platform.OS === 'web') return void setLogo('library');
    Alert.alert(t('sellerProfile.logoTitle'), undefined, [
      { text: t('profileEdit.photoCamera'), onPress: () => void setLogo('camera') },
      { text: t('profileEdit.photoLibrary'), onPress: () => void setLogo('library') },
      ...(logoPath ? [{ text: t('sellerProfile.logoRemove'), style: 'destructive' as const, onPress: () => void clearLogo() }] : []),
      { text: t('common.cancel'), style: 'cancel' as const },
    ]);
  };

  const withBusiness = canTradeName && hasBusiness === 'yes';
  const personName = profile?.full_name ?? '';
  const preview = identityOf({ full_name: personName, avatar_path: avatarPath, trade_name: tradeName.trim() || null, logo_path: logoPath, display_as: withBusiness ? displayAs : 'person' });

  const save = async () => {
    if (!userId) return;
    setSaving(true);
    setErrorKey(null);
    const failure =
      (await saveSellerProfile(userId, { roleTitle, tradeName: withBusiness ? tradeName : '', displayAs: withBusiness ? displayAs : 'person', receivesAtPlace: receivesAtPlace === 'yes', placeType, place, spaceFee, homeVisits: homeVisits === 'yes', serviceCity, radiusKm, travelFee })) ?? (await saveMyCategories(userId, picked));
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

      <Pressable accessibilityRole="button" onPress={() => router.push('/profile-edit')} style={[styles.userRow, { backgroundColor: theme.surface }]}>
        <Avatar name={personName || '?'} seed={userId ?? undefined} size={44} path={avatarPath} />
        <View style={styles.flex}>
          <Text numberOfLines={1} style={[styles.userName, { color: theme.text }]}>{personName}</Text>
          <Text style={[styles.hint, { color: theme.muted, marginTop: 0 }]}>{t('sellerProfile.userHint')}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={theme.muted} />
      </Pressable>

      {canTradeName ? (
        <Card>
          <Text style={[styles.q, { color: theme.text }]}>{t('sellerProfile.hasBusiness')}</Text>
          <Segmented<Choice> onCard value={hasBusiness} onChange={setHasBusiness} options={[{ key: 'yes', label: t('common.yes') }, { key: 'no', label: t('common.no') }]} />
        </Card>
      ) : null}

      {withBusiness ? (
        <Card>
          <SectionLabel>{t('sellerProfile.identity')}</SectionLabel>
          <View style={styles.sec} />
          <View style={styles.logoRow}>
            <View>
              <Avatar logo name={tradeName || '?'} seed={`${userId}-logo`} size={64} path={logoPath} />
              <Pressable accessibilityRole="button" accessibilityLabel={t('sellerProfile.logoTitle')} onPress={changeLogo} style={[styles.cam, { backgroundColor: theme.ink, borderColor: theme.surface }]}>
                <Ionicons name="camera" size={14} color="#FFFFFF" />
              </Pressable>
            </View>
            <Text style={[styles.hint, styles.flex, { color: theme.muted, marginTop: 0 }]}>{t('sellerProfile.logoHint')}</Text>
          </View>
          <TextField label={t('profileEdit.tradeName')} value={tradeName} onChangeText={setTradeName} maxLength={80} hint={t('profileEdit.tradeNameHint')} />
          <Text style={[styles.q, { color: theme.text }]}>{t('sellerProfile.presentAs')}</Text>
          <Segmented<'person' | 'business'> onCard value={displayAs} onChange={setDisplayAs} options={[{ key: 'person', label: t('sellerProfile.asPerson') }, { key: 'business', label: t('sellerProfile.asBusiness') }]} />
          <View style={[styles.preview, { backgroundColor: theme.bg }]}>
            <Text style={[styles.previewLabel, { color: theme.muted }]}>{t('sellerProfile.preview')}</Text>
            <View style={styles.previewRow}>
              <Avatar logo={preview.logo} name={preview.name || '?'} seed={userId ?? undefined} size={40} path={preview.path} />
              <View style={styles.flex}>
                <Text numberOfLines={1} style={[styles.userName, { color: theme.text }]}>{preview.name}</Text>
                <Text numberOfLines={1} style={[styles.hint, { color: theme.muted, marginTop: 0 }]}>{[roleTitle, preview.person].filter(Boolean).join(' · ')}</Text>
              </View>
            </View>
          </View>
        </Card>
      ) : null}

      <Card>
        <Text style={[styles.q, { color: theme.text }]}>{t('sellerProfile.atPlace')}</Text>
        <Segmented<Choice> onCard value={receivesAtPlace} onChange={setReceivesAtPlace} options={[{ key: 'yes', label: t('common.yes') }, { key: 'no', label: t('common.no') }]} />
      </Card>
      {receivesAtPlace === 'yes' ? (
        <Card>
          <SectionLabel>{t('sellerProfile.placeTitle')}</SectionLabel>
          <View style={styles.sec} />
          <TextField label={t('profileEdit.placeType')} value={placeType} onChangeText={setPlaceType} maxLength={40} hint={t('profileEdit.placeTypeHint')} />
          <AddressFields value={place} onChange={setPlace} />
          <TextField label={t('sellerProfile.spaceFee')} value={spaceFee} onChangeText={setSpaceFee} keyboardType="decimal-pad" placeholder="0" hint={t('profileEdit.feesHint')} />
        </Card>
      ) : null}

      <Card>
        <Text style={[styles.q, { color: theme.text }]}>{t('sellerProfile.homeVisits')}</Text>
        <Segmented<Choice> onCard value={homeVisits} onChange={setHomeVisits} options={[{ key: 'yes', label: t('common.yes') }, { key: 'no', label: t('common.no') }]} />
      </Card>
      {homeVisits === 'yes' ? (
        <Card>
          <SectionLabel>{t('sellerProfile.areaTitle')}</SectionLabel>
          <View style={styles.sec} />
          <CityField label={t('sellerProfile.areaCity')} value={serviceCity} onChange={setServiceCity} hint={t('sellerProfile.areaCityHint')} />
          <Text style={[styles.q, { color: theme.text }]}>{t('sellerProfile.radius')}</Text>
          <ChipRow>
            {RADII.map((km) => (
              <Chip key={km} label={`${km} km`} selected={radiusKm === km} onPress={() => setRadiusKm(km)} />
            ))}
          </ChipRow>
          <View style={styles.sec} />
          <TextField label={t('sellerProfile.travelFee')} value={travelFee} onChangeText={setTravelFee} keyboardType="decimal-pad" placeholder="0" hint={t('sellerProfile.radiusHint')} />
        </Card>
      ) : null}

      <Card>
        <SectionLabel>{t('sellerProfile.fieldTitle')}</SectionLabel>
        <View style={styles.sec} />
        <TextField label={t('profileEdit.roleTitle')} value={roleTitle} onChangeText={setRoleTitle} maxLength={60} />
        <Text style={[styles.q, { color: theme.text }]}>{t('explore.categories')}</Text>
        <ChipRow>
          {categories.map((c) => (
            <Chip key={c.key} label={c.name} selected={picked.includes(c.key)} onPress={() => toggleCategory(c.key)} />
          ))}
        </ChipRow>
      </Card>
      {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  gap: { height: 8 },
  sec: { height: 8 },
  pair: { flexDirection: 'row', gap: 8 },
  half: { flex: 1 },
  hint: { fontSize: 13, marginTop: -2, fontFamily: fonts.regular },
  q: { fontFamily: fonts.semibold, fontSize: 15, marginBottom: 8, marginTop: 4 },
  userRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 24, marginBottom: 12 },
  userName: { fontFamily: fonts.semibold, fontSize: 16 },
  logoRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 12 },
  cam: { position: 'absolute', right: -4, bottom: -4, width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  preview: { borderRadius: 16, padding: 12, marginTop: 12 },
  previewLabel: { fontFamily: fonts.medium, fontSize: 12, marginBottom: 8 },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  save: { height: 56, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontFamily: fonts.semibold, fontSize: 17 },
});
