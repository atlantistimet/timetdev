import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { fonts, useTheme } from '@/theme';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { pickAndSetAvatar, removeAvatar } from '@/lib/media';
import { Body, Button, Card, Chip, ChipRow, ErrorText, LoadingView, Screen, SectionLabel, Spacer, TextField, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { centsToEuroText } from '@/lib/my-services';
import { loadCategories, loadMyCategories, saveMyCategories, setAvailableNow, MAX_CATEGORIES, type Category } from '@/lib/explore';
import { loadMyProfile, saveMyProfile } from '@/lib/profile-edit';
import { loadMyPrivate } from '@/lib/my-private';
import { loadProfileLink, saveProfileLink } from '@/lib/public-profile';

export default function ProfileEditScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { session, profile } = useAuth();
  const userId = session?.user.id ?? null;
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [handle, setHandle] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [canTradeName, setCanTradeName] = useState(false);
  const [city, setCity] = useState('');
  const [bio, setBio] = useState('');
  const [link, setLink] = useState('');
  const [placeType, setPlaceType] = useState('');
  const [placeAddress, setPlaceAddress] = useState('');
  const [serviceArea, setServiceArea] = useState('');
  const [travelFee, setTravelFee] = useState('');
  const [spaceFee, setSpaceFee] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [until, setUntil] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [fullName, setFullName] = useState('');

  useEffect(() => {
    if (!userId) return;
    let active = true;
    (async () => {
      const [p, cats, mine] = await Promise.all([loadMyProfile(userId), loadCategories(i18n.language), loadMyCategories(userId)]);
      if (!active) return;
      setCategories(cats);
      setPicked(mine);
      setUntil(p?.available_until ?? null);
      setAvatarPath(p?.avatar_path ?? null);
      setFullName(profile?.full_name ?? '');
      setLink((await loadProfileLink(userId)) ?? '');
      const priv = await loadMyPrivate();
      if (!active) return;
      setCanTradeName(!!priv.data?.seller_subject && priv.data.seller_subject !== 'privato_occasionale');
      setNow(Date.now());
      if (p) {
        setHandle(p.handle ?? '');
        setRoleTitle(p.role_title ?? '');
        setTradeName(p.trade_name ?? '');
        setCity(p.city ?? '');
        setBio(p.bio ?? '');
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
  }, [userId, i18n.language, profile?.full_name]);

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

  const changeAvatar = async () => {
    if (!userId) return;
    setErrorKey(null);
    const r = await pickAndSetAvatar(userId, avatarPath);
    if (r.errorKey) setErrorKey(r.errorKey);
    else if (r.path) setAvatarPath(r.path);
  };
  const clearAvatar = async () => {
    if (!userId || !avatarPath) return;
    const failure = await removeAvatar(userId, avatarPath);
    if (failure) setErrorKey(failure);
    else setAvatarPath(null);
  };

  const save = async () => {
    if (!userId) return;
    setSaving(true);
    setErrorKey(null);
    const failure = (await saveMyProfile(userId, { handle, roleTitle, tradeName: canTradeName ? tradeName : '', city, bio, placeType, placeAddress, serviceArea, travelFee, spaceFee })) ?? (await saveProfileLink(userId, link)) ?? (await saveMyCategories(userId, picked));
    setSaving(false);
    if (failure) setErrorKey(failure);
    else router.replace('/seller');
  };

  return (
    <Screen back>
      <Title>{t('profileEdit.title')}</Title>
      <Spacer />
      <Card>
        <SectionLabel>{t('profileEdit.secIntro')}</SectionLabel>
        <View style={styles.avatarRow}>
          <Avatar name={fullName || '?'} seed={userId ?? undefined} size={64} path={avatarPath} />
          <View style={styles.avatarButtons}>
            <Button title={avatarPath ? t('profileEdit.photoChange') : t('profileEdit.photoAdd')} variant="ghost" onPress={() => void changeAvatar()} />
            {avatarPath ? <Button title={t('profileEdit.photoRemove')} variant="ghost" onPress={() => void clearAvatar()} /> : null}
          </View>
        </View>
        <TextField label={t('profileEdit.handle')} value={handle} onChangeText={setHandle} autoCapitalize="none" autoCorrect={false} maxLength={30} hint={t('profileEdit.handleHint')} />
        {canTradeName ? <TextField label={t('profileEdit.tradeName')} value={tradeName} onChangeText={setTradeName} maxLength={80} hint={t('profileEdit.tradeNameHint')} /> : null}
        <View style={styles.pair}>
          <View style={styles.half}><TextField label={t('profileEdit.roleTitle')} value={roleTitle} onChangeText={setRoleTitle} maxLength={60} /></View>
          <View style={styles.half}><TextField label={t('profileEdit.city')} value={city} onChangeText={setCity} maxLength={60} /></View>
        </View>
        <TextField label={t('profileEdit.bio')} value={bio} onChangeText={setBio} multiline maxLength={500} />
        <TextField label={t('profileEdit.link')} value={link} onChangeText={setLink} autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={200} hint={t('profileEdit.linkHint')} />
      </Card>
      <Card>
        <SectionLabel>{t('profileEdit.secPlace')}</SectionLabel>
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
        <ChipRow>
          {categories.map((c) => (
            <Chip key={c.key} label={c.name} selected={picked.includes(c.key)} onPress={() => toggleCategory(c.key)} />
          ))}
        </ChipRow>
      </Card>
      <Card>
        <SectionLabel>{t('explore.availability')}</SectionLabel>
        <Body muted>{activeUntil ? t('explore.activeUntil', { time: activeUntil }) : t('explore.availabilityHint')}</Body>
        <ChipRow>
          <Chip label={t('explore.hours1')} selected={false} onPress={() => void setAvailability(1)} />
          <Chip label={t('explore.hours2')} selected={false} onPress={() => void setAvailability(2)} />
          <Chip label={t('explore.hours4')} selected={false} onPress={() => void setAvailability(4)} />
          <Chip label={t('explore.off')} selected={!activeUntil} onPress={() => void setAvailability(null)} />
        </ChipRow>
      </Card>
      {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
      <Spacer />
      <Button title={t('policy.save')} onPress={() => void save()} loading={saving} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  avatarButtons: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  pair: { flexDirection: 'row', gap: 8 },
  half: { flex: 1 },
  hint: { fontSize: 13, marginTop: -2, fontFamily: fonts.regular },
});
