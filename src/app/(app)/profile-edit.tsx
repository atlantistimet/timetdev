import { useEffect, useState } from 'react';
import { Alert, Platform, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { Pressable } from '@/components/Pressable';
import { Body, ErrorText, LoadingView, Screen, Spacer, TextField } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { pickAndSetAvatar, removeAvatar } from '@/lib/media';
import { loadMyProfile, saveMyProfile } from '@/lib/profile-edit';
import { loadProfileLink, saveProfileLink } from '@/lib/public-profile';
import { fonts, useTheme } from '@/theme';

/** Una riga del profilo: nome a sinistra, valore da scrivere a destra. */
function InfoRow({ label, last, ...input }: { label: string; last?: boolean } & TextInputProps) {
  const theme = useTheme();
  return (
    <View style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.line }]}>
      <Text style={[styles.rowLabel, { color: theme.muted }]}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={theme.muted} style={[styles.rowInput, { color: theme.text }]} {...input} />
    </View>
  );
}

/** «Profilo» della persona, dal tab Profilo: foto, nome, nome utente, città, link e bio. Il resto sta nell'Area venditore. */
export default function ProfileEditScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { session, profile, updateProfile } = useAuth();
  const userId = session?.user.id ?? null;
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [handle, setHandle] = useState('');
  const [city, setCity] = useState('');
  const [bio, setBio] = useState('');
  const [link, setLink] = useState('');
  const [avatarPath, setAvatarPath] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    (async () => {
      const [p, l] = await Promise.all([loadMyProfile(userId), loadProfileLink(userId)]);
      if (!active) return;
      setLink(l ?? '');
      setAvatarPath(p?.avatar_path ?? null);
      if (p) {
        // profili vecchi senza nome e cognome separati: la prima parola è il nome, il resto il cognome
        const [firstWord = '', ...rest] = (profile?.full_name ?? '').trim().split(/\s+/);
        setFirstName(p.first_name ?? firstWord);
        setLastName(p.last_name ?? rest.join(' '));
        setHandle(p.handle ?? '');
        setCity(p.city ?? '');
        setBio(p.bio ?? '');
      }
      setReady(true);
    })();
    return () => {
      active = false;
    };
  }, [userId, profile?.full_name]);

  if (!ready) return <LoadingView />;

  const setAvatar = async (source: 'camera' | 'library') => {
    if (!userId) return;
    setErrorKey(null);
    const r = await pickAndSetAvatar(userId, avatarPath, source);
    if (r.errorKey) setErrorKey(r.errorKey);
    else if (r.path) setAvatarPath(r.path);
  };
  const clearAvatar = async () => {
    if (!userId || !avatarPath) return;
    const failure = await removeAvatar(userId, avatarPath);
    if (failure) setErrorKey(failure);
    else setAvatarPath(null);
  };
  // l'icona sulla foto apre la scelta: scattare, scegliere dal rullino, (se c'è) togliere la foto
  const changeAvatar = () => {
    if (Platform.OS === 'web') return void setAvatar('library');
    Alert.alert(t('profileEdit.photoTitle'), undefined, [
      { text: t('profileEdit.photoCamera'), onPress: () => void setAvatar('camera') },
      { text: t('profileEdit.photoLibrary'), onPress: () => void setAvatar('library') },
      ...(avatarPath ? [{ text: t('profileEdit.photoRemove'), style: 'destructive' as const, onPress: () => void clearAvatar() }] : []),
      { text: t('common.cancel'), style: 'cancel' as const },
    ]);
  };

  const save = async () => {
    if (!userId) return;
    setSaving(true);
    setErrorKey(null);
    const failure = (await saveMyProfile(userId, { firstName, lastName, handle, city, bio })) ?? (await saveProfileLink(userId, link));
    setSaving(false);
    if (failure) return setErrorKey(failure);
    updateProfile({ full_name: `${firstName.trim()} ${lastName.trim()}`.replace(/\s+/g, ' ') });
    router.back();
  };

  return (
    <Screen
      back
      footer={
        <Pressable accessibilityRole="button" disabled={saving} onPress={() => void save()} style={[styles.save, { backgroundColor: theme.primary, opacity: saving ? 0.6 : 1 }]}>
          <Text style={[styles.saveText, { color: theme.onPrimary }]}>{saving ? t('common.loading') : t('policy.save')}</Text>
        </Pressable>
      }>
      <View style={styles.head}>
        <View>
          <Avatar name={`${firstName} ${lastName}`.trim() || '?'} seed={userId ?? undefined} size={72} path={avatarPath} />
          <Pressable accessibilityRole="button" accessibilityLabel={avatarPath ? t('profileEdit.photoChange') : t('profileEdit.photoAdd')} onPress={changeAvatar} style={[styles.cam, { backgroundColor: theme.ink, borderColor: theme.bg }]}>
            <Ionicons name="camera" size={14} color="#FFFFFF" />
          </Pressable>
        </View>
        <View style={styles.flex}>
          <Text style={[styles.title, { color: theme.text }]}>{t('profileEdit.title')}</Text>
          {handle ? <Text style={[styles.handle, { color: theme.muted }]}>@{handle.trim().toLowerCase()}</Text> : null}
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: theme.surface }]}>
        <InfoRow label={t('profileEdit.firstName')} value={firstName} onChangeText={setFirstName} autoComplete="given-name" textContentType="givenName" maxLength={40} />
        <InfoRow label={t('profileEdit.lastName')} value={lastName} onChangeText={setLastName} autoComplete="family-name" textContentType="familyName" maxLength={40} />
        <InfoRow label={t('profileEdit.handle')} value={handle} onChangeText={setHandle} autoCapitalize="none" autoCorrect={false} maxLength={30} />
        <InfoRow label={t('profileEdit.city')} value={city} onChangeText={setCity} maxLength={60} />
        <InfoRow label={t('profileEdit.link')} value={link} onChangeText={setLink} autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={200} placeholder={t('profileEdit.linkPlaceholder')} last />
      </View>
      <Text style={[styles.hint, { color: theme.muted }]}>{t('profileEdit.handleHint')}</Text>

      <Spacer size={8} />
      <TextField label={t('profileEdit.bio')} value={bio} onChangeText={setBio} multiline maxLength={500} />
      <Body muted>{t('profileEdit.sellerNote')}</Body>
      {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 16 },
  cam: { position: 'absolute', right: -2, bottom: -2, width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  title: { fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -0.6 },
  handle: { fontFamily: fonts.regular, fontSize: 14, marginTop: 2 },
  card: { borderRadius: 20, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
  rowLabel: { fontFamily: fonts.regular, fontSize: 14, width: 96 },
  rowInput: { flex: 1, fontFamily: fonts.medium, fontSize: 16, textAlign: 'right', paddingVertical: 12 },
  hint: { fontFamily: fonts.regular, fontSize: 13, marginTop: 8, marginHorizontal: 4 },
  save: { height: 56, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontFamily: fonts.semibold, fontSize: 17 },
});
