import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { StaticMap } from '@/components/StaticMap';
import { formatEuro } from '@/lib/booking';
import { publicAddress, type PublicPlace, type SellerAreaRow } from '@/lib/seller-places';
import { fonts, useTheme } from '@/theme';

/**
 * Scheda «Dove» di un servizio, uguale per il luogo del venditore e per il domicilio: mappa, nome, via e città (l'indirizzo
 * completo si vede solo a prenotazione conclusa), costo del servizio e costo aggiuntivo (spazio o domicilio).
 */
export function PlaceCard({ place, area, serviceLabel, feeCents, perSession }: { place: PublicPlace | null; area: SellerAreaRow | null; serviceLabel: string; feeCents: number; perSession?: boolean }) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const home = !!area && !place;
  const point = home ? { lat: area!.lat, lng: area!.lng, radiusM: area!.radius_km * 1000 } : place && place.map_lat !== null && place.map_lng !== null ? { lat: place.map_lat, lng: place.map_lng, radiusM: 300 } : null;
  const title = home ? t('placeCard.homeTitle', { city: area!.city, km: area!.radius_km }) : place ? publicAddress(place) : '';
  const label = home ? t('placeCard.homeLabel') : place?.name ?? '';
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }]}>
      <View style={styles.row}>
        {point ? <StaticMap lat={point.lat} lng={point.lng} radiusM={point.radiusM} width={84} height={84} radius={16} label={title} /> : null}
        <View style={styles.flex}>
          <Text numberOfLines={1} style={[styles.label, { color: theme.muted }]}>{label}</Text>
          <Text numberOfLines={2} style={[styles.title, { color: theme.text }]}>{title}</Text>
          <View style={styles.note}>
            <Ionicons name={home ? 'home-outline' : 'lock-closed-outline'} size={13} color={theme.muted} />
            <Text style={[styles.noteText, { color: theme.muted }]}>{t(home ? 'placeCard.homeNote' : 'placeCard.addressNote')}</Text>
          </View>
        </View>
      </View>
      <View style={[styles.divider, { backgroundColor: theme.fill }]} />
      <View style={styles.cost}>
        <Text style={[styles.costLabel, { color: theme.muted }]}>{t('placeCard.service')}</Text>
        <Text style={[styles.costValue, { color: theme.text }]}>{serviceLabel}</Text>
      </View>
      {feeCents > 0 ? (
        <View style={styles.cost}>
          <Text style={[styles.costLabel, { color: theme.muted }]}>{t(home ? 'placeCard.home' : 'placeCard.space')}</Text>
          <Text style={[styles.costValue, { color: theme.text }]}>{`${formatEuro(feeCents, i18n.language)}${perSession ? ` ${t('book.perSession')}` : ''}`}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: { borderRadius: 24, padding: 14, marginBottom: 12 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  label: { fontFamily: fonts.medium, fontSize: 12 },
  title: { fontFamily: fonts.semibold, fontSize: 16, marginTop: 1 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  noteText: { fontFamily: fonts.regular, fontSize: 12, flex: 1 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 10 },
  cost: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  costLabel: { fontFamily: fonts.regular, fontSize: 13 },
  costValue: { fontFamily: fonts.semibold, fontSize: 13 },
});
