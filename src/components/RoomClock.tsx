import { Platform, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/Pressable';
import { fonts, useTheme } from '@/theme';

/**
 * Riquadro del tempo in alto a sinistra nelle stanze video (chiamate al minuto e sessioni).
 * Telefono: tempo trascorso e, a destra, prezzo o etichetta. Desktop: più ampio, con «trascorso / totale» e la linea del tempo se c'è `progress`.
 */
export function RoomClock({ elapsed, total, right, progress, warn, onAdd, addLabel }: { elapsed: string; total?: string; right?: string; progress?: number; warn?: string; onAdd?: () => void; addLabel?: string }) {
  const theme = useTheme();
  const web = Platform.OS === 'web';
  return (
    <View style={[styles.pill, web && styles.pillWeb]}>
      <View style={styles.row}>
        <View style={styles.times}>
          <Text style={[styles.big, web && styles.bigWeb, { color: theme.accent }]}>{elapsed}</Text>
          {web && total ? <Text style={styles.total}>{`/ ${total}`}</Text> : null}
        </View>
        {right ? <Text style={[styles.right, web && styles.rightWeb]}>{right}</Text> : null}
        {web && onAdd ? (
          <Pressable accessibilityRole="button" accessibilityLabel={addLabel} onPress={onAdd} style={[styles.add, { backgroundColor: theme.accent }]}>
            <Text style={[styles.addText, { color: theme.ink }]}>+</Text>
          </Pressable>
        ) : null}
      </View>
      {progress !== undefined ? (
        <View style={[styles.track, web && styles.trackWeb]}>
          <View style={[styles.fill, { width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`, backgroundColor: theme.accent }]} />
        </View>
      ) : null}
      {warn ? <Text style={styles.warn}>{warn}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { alignSelf: 'flex-start', minWidth: 150, borderRadius: 22, paddingVertical: 8, paddingHorizontal: 14, gap: 6, backgroundColor: 'rgba(21,21,21,0.62)' },
  pillWeb: { minWidth: 280, borderRadius: 24, paddingVertical: 14, paddingHorizontal: 20, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 16 },
  times: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  big: { fontFamily: fonts.semibold, fontSize: 24, letterSpacing: -1 },
  bigWeb: { fontSize: 28, letterSpacing: -1.2 },
  total: { color: 'rgba(255,255,255,0.65)', fontFamily: fonts.medium, fontSize: 16 },
  right: { color: '#FFFFFF', fontFamily: fonts.medium, fontSize: 13 },
  rightWeb: { fontSize: 15 },
  track: { height: 3, borderRadius: 2, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.25)' },
  trackWeb: { height: 5, borderRadius: 3 },
  fill: { height: '100%', borderRadius: 3 },
  add: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  addText: { fontFamily: fonts.semibold, fontSize: 20, lineHeight: 22 },
  warn: { color: '#FDA29B', fontFamily: fonts.medium, fontSize: 13, lineHeight: 17, maxWidth: 260 },
});
