import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { CityField } from '@/components/CityField';
import { Pressable } from '@/components/Pressable';
import { SheetModal } from '@/components/SheetModal';
import { Chip, ChipRow, ErrorText, TextField } from '@/components/ui';
import { type CitySuggestion } from '@/lib/geo';
import { centsToEuroText, parseEuroToCents } from '@/lib/my-services';
import { deleteArea, saveArea, type SellerAreaRow } from '@/lib/seller-places';
import { fonts, useTheme } from '@/theme';

const RADII = [3, 5, 10, 15, 20, 30, 50, 100];

/** Modulo di una città a domicilio (nuova o da modificare): città, raggio massimo e costo della trasferta. */
export function AreaFormSheet({ visible, area, sellerId, onClose, onSaved }: { visible: boolean; area: SellerAreaRow | null; sellerId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [city, setCity] = useState<CitySuggestion | null>(null);
  const [radiusKm, setRadiusKm] = useState<number | null>(null);
  const [fee, setFee] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    if (!visible) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setCity(area ? { city: area.city, province: area.province ?? '', label: `${area.city}${area.province ? ` (${area.province})` : ''}`, lat: area.lat, lng: area.lng } : null);
    setRadiusKm(area?.radius_km ?? null);
    setFee(area && area.fee_cents ? centsToEuroText(area.fee_cents) : '');
    setErrorKey(null);
    setBusy(false);
    setFormKey((k) => k + 1); // il campo città riparte col suo testo
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [visible, area]);

  const save = async () => {
    const cents = fee.trim() ? parseEuroToCents(fee) : 0;
    if (cents === null || cents > 100_000) return setErrorKey('places.errors.fee');
    setBusy(true);
    setErrorKey(null);
    const res = await saveArea({ id: area?.id ?? null, sellerId, city, radiusKm, feeCents: cents });
    setBusy(false);
    if (res.id) onSaved(res.id);
    else setErrorKey(res.errorKey);
  };

  const remove = async () => {
    if (!area) return;
    setBusy(true);
    const failure = await deleteArea(area.id);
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
          <Text style={[styles.title, { color: theme.text }]}>{t(area ? 'places.editArea' : 'places.newArea')}</Text>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.scroll}>
            <CityField key={formKey} label={t('places.areaCity')} value={city} onChange={setCity} hint={t('places.areaCityHint')} />
            <Text style={[styles.q, { color: theme.text }]}>{t('places.radius')}</Text>
            <ChipRow>
              {RADII.map((km) => (
                <Chip key={km} label={`${km} km`} selected={radiusKm === km} onPress={() => setRadiusKm(km)} />
              ))}
            </ChipRow>
            <View style={styles.gap} />
            <TextField label={t('places.travelFee')} value={fee} onChangeText={setFee} keyboardType="decimal-pad" placeholder="0" hint={t('places.travelFeeHint')} />
            {errorKey ? <ErrorText>{t(errorKey)}</ErrorText> : null}
          </ScrollView>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void save()} style={[styles.btn, { backgroundColor: theme.primary, opacity: busy ? 0.6 : 1 }]}>
            <Text style={[styles.btnText, { color: theme.onPrimary }]}>{busy ? t('common.loading') : t('places.save')}</Text>
          </Pressable>
          {area ? (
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
  q: { fontFamily: fonts.semibold, fontSize: 15, marginBottom: 8, marginTop: 4 },
  gap: { height: 8 },
  btn: { height: 54, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: fonts.semibold, fontSize: 15 },
});
