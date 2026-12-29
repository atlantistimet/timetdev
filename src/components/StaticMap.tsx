import { Image, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/theme';

const TILE = 256;
const TILE_URL = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;

/**
 * Mappa di OpenStreetMap senza librerie native: una griglia di tessere 3×3 attorno al punto, con un cerchio che indica la zona
 * (raggio in metri). Il punto non è l'indirizzo esatto: per i luoghi è già sfocato dal database, il cerchio copre l'area.
 * Lo zoom si sceglie perché il cerchio stia dentro il riquadro.
 */
export function StaticMap({ lat, lng, radiusM, width, height, radius = 16, label }: { lat: number; lng: number; radiusM: number; width: number; height: number; radius?: number; label?: string }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const mPerPxAt0 = 156543.03;
  const cos = Math.cos((lat * Math.PI) / 180);
  // il cerchio occupa al massimo l'80% del lato corto
  const fit = Math.floor(Math.log2((mPerPxAt0 * cos * Math.min(width, height) * 0.8) / (2 * radiusM)));
  const zoom = Math.max(3, Math.min(16, fit));
  const n = 2 ** zoom;
  const xf = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yf = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const x0 = Math.floor(xf);
  const y0 = Math.floor(yf);
  const mPerPx = (mPerPxAt0 * cos) / n;
  const circle = Math.max(14, (2 * radiusM) / mPerPx);
  const tiles: { key: string; uri: string; left: number; top: number }[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const x = ((x0 + dx) % n + n) % n;
      const y = y0 + dy;
      if (y < 0 || y >= n) continue;
      tiles.push({ key: `${dx}:${dy}`, uri: TILE_URL(zoom, x, y), left: width / 2 + (x0 + dx - xf) * TILE, top: height / 2 + (y0 + dy - yf) * TILE });
    }
  }
  return (
    <View accessibilityRole="image" accessibilityLabel={label} style={[styles.box, { width, height, borderRadius: radius, backgroundColor: theme.fill }]}>
      {tiles.map((tile) => (
        <Image key={tile.key} source={{ uri: tile.uri }} style={{ position: 'absolute', left: tile.left, top: tile.top, width: TILE, height: TILE }} />
      ))}
      <View style={[styles.circle, { width: circle, height: circle, borderRadius: circle / 2, left: width / 2 - circle / 2, top: height / 2 - circle / 2, backgroundColor: 'rgba(231,255,103,0.45)', borderColor: theme.ink }]} />
      {circle > 30 ? null : <View style={[styles.dot, { left: width / 2 - 7, top: height / 2 - 7, backgroundColor: theme.accent, borderColor: theme.ink }]} />}
      <Text numberOfLines={1} style={styles.credit}>{t('map.credit')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: 'hidden' },
  circle: { position: 'absolute', borderWidth: 2 },
  dot: { position: 'absolute', width: 14, height: 14, borderRadius: 7, borderWidth: 3 },
  credit: { position: 'absolute', right: 3, bottom: 1, fontSize: 7, color: '#444444', backgroundColor: 'rgba(255,255,255,0.7)', paddingHorizontal: 2, borderRadius: 3 },
});
