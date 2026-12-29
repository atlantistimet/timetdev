import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { AddressFields } from '@/components/AddressFields';
import { Pressable } from '@/components/Pressable';
import { SheetModal } from '@/components/SheetModal';
import { ErrorText, TextField } from '@/components/ui';
import { centsToEuroText, parseEuroToCents } from '@/lib/my-services';
import { EMPTY_ADDRESS, type AddressValue } from '@/lib/geo';
import { deletePlace, savePlace, type SellerPlaceRow } from '@/lib/seller-places';
import { fonts, useTheme } from '@/theme';

/** Modulo di un luogo di ricevimento (nuovo o da modificare): nome, indirizzo, costo dello spazio. Si apre dalla scheda Luoghi e dal menu del servizio. */
export function PlaceFormSheet({ visible, place, onClose, onSaved }: { visible: boolean; place: SellerPlaceRow | null; onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [name, setName] = useState('');
  const [address, setAddress] = useState<AddressValue>(EMPTY_ADDRESS);
  const [fee, setFee] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    // a ogni apertura si riparte dal luogo da modificare (o da zero)
    /* eslint-disable react-hooks/set-state-in-effect */
    setName(place?.name ?? '');
    setAddress(place ? { street: place.street, number: place.number ?? '', postal_code: place.postal_code ?? '', city: place.city, province: place.province ?? '' } : EMPTY_ADDRESS);
    setFee(place && place.fee_cents ? centsToEuroText(place.fee_cents) : '');
    setErrorKey(null);
    setBusy(false);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [visible, place]);

  const save = async () => {
    const cents = fee.trim() ? parseEuroToCents(fee) : 0;
    if (cents === null || cents > 100_000) return setErrorKey('places.errors.fee');
    setBusy(true);
    setErrorKey(null);
    const res = await savePlace({ id: place?.id ?? null, name, address, feeCents: cents });
    setBusy(false);
    if (res.id) onSaved(res.id);
    else setErrorKey(res.errorKey);
  };

  const remove = async () => {
    if (!place) return;
    setBusy(true);
    const failure = await deletePlace(place.id);
    setBusy(false);
    if (failure) setErrorKey(failure);
    else onClose();
  };

  return (
    <SheetModal visible={visible} onRequestClose={onClose}>
      <View style={styles.scrim}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={onClose} style={StyleSheet.absoluteFill} />
        <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
          <View style={[styles.grabber, { backgroundColor: theme.fill }]} />
          <Text style={[styles.title, { color: theme.text }]}>{t(place ? 'places.editPlace' : 'places.newPlace')}</Text>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.scroll}>
            <TextField label={t('places.name')} value={name} onChangeText={setName} maxLength={60} hint={t('places.nameHint')} />
            <AddressFields value={address} onChange={setAddress} />
            <TextField label={t('places.fee')} value={fee} onChangeText={setFee} keyboardType="decimal-pad" placeholder="0" hint={t('places.feeHint')} />
            <Text style={[styles.privacy, { color: theme.muted }]}>{t('places.privacy')}</Text>
            {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
          </ScrollView>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void save()} style={[styles.btn, { backgroundColor: theme.primary, opacity: busy ? 0.6 : 1 }]}>
            <Text style={[styles.btnText, { color: theme.onPrimary }]}>{busy ? t('common.loading') : t('places.save')}</Text>
          </Pressable>
          {place ? (
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void remove()} style={[styles.btn, { backgroundColor: theme.bg }]}>
              <Text style={[styles.btnText, { color: theme.danger }]}>{t('places.delete')}</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={[styles.btn, { backgroundColor: theme.bg }]}>
            <Text style={[styles.btnText, { color: theme.text }]}>{t('common.cancel')}</Text>
          </Pressable>
        </View>
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 40, borderTopRightRadius: 40, padding: 22, paddingBottom: 28, gap: 12, maxWidth: 520, width: '100%', alignSelf: 'center', maxHeight: '92%' },
  grabber: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center' },
  title: { fontFamily: fonts.semibold, fontSize: 26, letterSpacing: -1 },
  scroll: { flexGrow: 0 },
  privacy: { fontFamily: fonts.regular, fontSize: 12, marginTop: 4, marginBottom: 8 },
  btn: { height: 54, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: fonts.semibold, fontSize: 15 },
});
