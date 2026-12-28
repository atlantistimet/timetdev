import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Pressable } from '@/components/Pressable';
import { fonts, useTheme } from '@/theme';

const SIZE = 54;
const STROKE = 3.5;
const R = (SIZE - STROKE) / 2;
const LEN = 2 * Math.PI * R;

/**
 * Elemento centrale della barra dei comandi in chiamata: un anello che si consuma con il tempo che resta, con i minuti al centro.
 * Uguale per chiamate al minuto e sessioni prenotate; con `onPress` (chiamate al minuto) il tocco aggiunge minuti e compare un piccolo «+».
 */
export function CallRing({ secondsLeft, fraction, onPress, label }: { secondsLeft: number; fraction: number; onPress?: () => void; label: string }) {
  const theme = useTheme();
  const urgent = secondsLeft < 180;
  const color = urgent ? '#FF7A6E' : theme.accent;
  const text = secondsLeft >= 60 ? `${Math.ceil(secondsLeft / 60)}'` : `${secondsLeft}s`;
  const ring = (
    <View style={styles.box}>
      <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} stroke="rgba(255,255,255,0.18)" strokeWidth={STROKE} fill="none" />
        <Circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={R}
          stroke={color}
          strokeWidth={STROKE}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${LEN}`}
          strokeDashoffset={LEN * (1 - Math.min(1, Math.max(0, fraction)))}
          rotation={-90}
          originX={SIZE / 2}
          originY={SIZE / 2}
        />
      </Svg>
      <Text style={[styles.text, { color }]}>{text}</Text>
      {onPress ? (
        <View style={[styles.plus, { backgroundColor: theme.accent }]}>
          <Text style={[styles.plusText, { color: theme.ink }]}>+</Text>
        </View>
      ) : null}
    </View>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      {ring}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={label}>{ring}</View>
  );
}

const styles = StyleSheet.create({
  box: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  text: { fontFamily: fonts.semibold, fontSize: 16, letterSpacing: -0.5 },
  plus: { position: 'absolute', top: -2, right: -2, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  plusText: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 16 },
});
