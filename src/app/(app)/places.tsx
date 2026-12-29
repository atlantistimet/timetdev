import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { AreaFormSheet } from '@/components/AreaFormSheet';
import { PlaceFormSheet } from '@/components/PlaceFormSheet';
import { Pressable } from '@/components/Pressable';
import { Segmented } from '@/components/Segmented';
import { LoadingView, Screen, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { formatEuro } from '@/lib/booking';
import { loadMyAreas, loadMyPlaces, type SellerAreaRow, type SellerPlaceRow } from '@/lib/seller-places';
import { fonts, useTheme } from '@/theme';

type Tab = 'places' | 'areas';

/** «Luoghi» dell'Area venditore: dove ricevi i clienti e le città dove vai a domicilio, ognuno con il suo costo. Ogni servizio ne sceglie uno. */
export default function PlacesScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [tab, setTab] = useState<Tab>('places');
  const [places, setPlaces] = useState<(SellerPlaceRow & { services: number })[] | null>(null);
  const [areas, setAreas] = useState<(SellerAreaRow & { services: number })[] | null>(null);
  const [placeSheet, setPlaceSheet] = useState<{ open: boolean; place: SellerPlaceRow | null }>({ open: false, place: null });
  const [areaSheet, setAreaSheet] = useState<{ open: boolean; area: SellerAreaRow | null }>({ open: false, area: null });

  const reload = useCallback(async () => {
    if (!userId) return;
    const [p, a] = await Promise.all([loadMyPlaces(), loadMyAreas(userId)]);
    setPlaces(p);
    setAreas(a);
  }, [userId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  if (!userId || !places || !areas) return <LoadingView />;
  const fmt = (cents: number) => formatEuro(cents, i18n.language);
  const servicesText = (n: number) => t('places.servicesCount', { count: n });

  return (
    <Screen back>
      <Title>{t('places.title')}</Title>
      <View style={styles.gap} />
      <Segmented<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { key: 'places', label: t('places.tabPlaces', { count: places.length }) },
          { key: 'areas', label: t('places.tabAreas', { count: areas.length }) },
        ]}
      />
      {tab === 'places' ? (
        <>
          <Text style={[styles.hint, { color: theme.muted }]}>{t('places.placesHint')}</Text>
          {places.map((p) => (
            <Pressable key={p.id} accessibilityRole="button" onPress={() => setPlaceSheet({ open: true, place: p })} style={[styles.card, { backgroundColor: theme.surface }]}>
              <View style={styles.cardTop}>
                <Text numberOfLines={1} style={[styles.cardTitle, { color: theme.text }]}>{p.name}</Text>
                <Ionicons name="pencil-outline" size={18} color={theme.muted} />
              </View>
              <Text style={[styles.cardSub, { color: theme.muted }]}>{[`${p.street}${p.number ? ` ${p.number}` : ''}`, [p.postal_code, p.city, p.province ? `(${p.province})` : null].filter(Boolean).join(' ')].join(', ')}</Text>
              <View style={styles.chips}>
                <View style={[styles.chip, { backgroundColor: theme.bg }]}><Text style={[styles.chipText, { color: theme.text }]}>{p.fee_cents > 0 ? t('places.feeChip', { amount: fmt(p.fee_cents) }) : t('places.noFee')}</Text></View>
                <View style={[styles.chip, { backgroundColor: theme.bg }]}><Text style={[styles.chipText, { color: theme.text }]}>{servicesText(p.services)}</Text></View>
              </View>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" onPress={() => setPlaceSheet({ open: true, place: null })} style={[styles.add, { backgroundColor: theme.accent }]}>
            <Ionicons name="add" size={20} color={theme.onAccent} />
            <Text style={[styles.addText, { color: theme.onAccent }]}>{t('places.addPlace')}</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text style={[styles.hint, { color: theme.muted }]}>{t('places.areasHint')}</Text>
          {areas.map((a) => (
            <Pressable key={a.id} accessibilityRole="button" onPress={() => setAreaSheet({ open: true, area: a })} style={[styles.card, { backgroundColor: theme.surface }]}>
              <View style={styles.cardTop}>
                <Text numberOfLines={1} style={[styles.cardTitle, { color: theme.text }]}>{a.city}</Text>
                <Ionicons name="pencil-outline" size={18} color={theme.muted} />
              </View>
              <Text style={[styles.cardSub, { color: theme.muted }]}>{t('places.areaSub', { km: a.radius_km })}</Text>
              <View style={styles.chips}>
                <View style={[styles.chip, { backgroundColor: theme.bg }]}><Text style={[styles.chipText, { color: theme.text }]}>{a.fee_cents > 0 ? t('places.travelChip', { amount: fmt(a.fee_cents) }) : t('places.noFee')}</Text></View>
                <View style={[styles.chip, { backgroundColor: theme.bg }]}><Text style={[styles.chipText, { color: theme.text }]}>{servicesText(a.services)}</Text></View>
              </View>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" onPress={() => setAreaSheet({ open: true, area: null })} style={[styles.add, { backgroundColor: theme.accent }]}>
            <Ionicons name="add" size={20} color={theme.onAccent} />
            <Text style={[styles.addText, { color: theme.onAccent }]}>{t('places.addArea')}</Text>
          </Pressable>
        </>
      )}
      <PlaceFormSheet
        visible={placeSheet.open}
        place={placeSheet.place}
        onClose={() => {
          setPlaceSheet((s) => ({ ...s, open: false }));
          void reload();
        }}
        onSaved={() => {
          setPlaceSheet((s) => ({ ...s, open: false }));
          void reload();
        }}
      />
      <AreaFormSheet
        visible={areaSheet.open}
        area={areaSheet.area}
        sellerId={userId}
        onClose={() => {
          setAreaSheet((s) => ({ ...s, open: false }));
          void reload();
        }}
        onSaved={() => {
          setAreaSheet((s) => ({ ...s, open: false }));
          void reload();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { height: 8 },
  hint: { fontFamily: fonts.regular, fontSize: 13, marginBottom: 12 },
  card: { borderRadius: 24, padding: 16, marginBottom: 10 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { fontFamily: fonts.semibold, fontSize: 17, flex: 1 },
  cardSub: { fontFamily: fonts.regular, fontSize: 13, marginTop: 3, marginBottom: 10 },
  chips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 7 },
  chipText: { fontFamily: fonts.medium, fontSize: 12 },
  add: { height: 54, borderRadius: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 8 },
  addText: { fontFamily: fonts.semibold, fontSize: 15 },
});
