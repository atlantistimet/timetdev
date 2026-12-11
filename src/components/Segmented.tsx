import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/Pressable';
import { fonts, useTheme } from '@/theme';

/** Due o più schede affiancate in una pillola: quella scelta è piena. */
export function Segmented<K extends string>({ value, options, onChange }: { value: K; options: { key: K; label: string }[]; onChange: (key: K) => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.wrap, { backgroundColor: theme.surface }]}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={o.key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(o.key)} style={[styles.item, on && { backgroundColor: theme.ink }]}>
            <Text style={[styles.text, { color: on ? '#FFFFFF' : theme.text }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 999, marginBottom: 12 },
  item: { flex: 1, height: 40, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  text: { fontFamily: fonts.semibold, fontSize: 14 },
});
