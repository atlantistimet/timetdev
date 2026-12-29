import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Pressable } from '@/components/Pressable';
import { fonts, useTheme } from '@/theme';

export type PickerOption = { id: string; label: string; sub?: string };

/** Menu a tendina per scegliere il luogo (o la città) di un servizio: l'ultima voce permette di crearne un altro. */
export function PlacePicker({ label, options, value, onChange, createLabel, onCreate, emptyLabel }: { label: string; options: PickerOption[]; value: string | null; onChange: (id: string) => void; createLabel: string; onCreate: () => void; emptyLabel: string }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.id === value) ?? null;
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }]}>
      <Text style={[styles.label, { color: theme.muted }]}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((o) => !o)} style={[styles.field, { backgroundColor: theme.bg, borderColor: open ? theme.ink : 'transparent' }]}>
        <View style={styles.flex}>
          <Text numberOfLines={1} style={[styles.value, { color: current ? theme.text : theme.muted }]}>{current ? current.label : emptyLabel}</Text>
          {current?.sub ? <Text numberOfLines={1} style={[styles.sub, { color: theme.muted }]}>{current.sub}</Text> : null}
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={theme.muted} />
      </Pressable>
      {open ? (
        <View style={[styles.menu, { backgroundColor: theme.bg }]}>
          {options.map((o) => (
            <Pressable key={o.id} accessibilityRole="button" accessibilityState={{ selected: o.id === value }} onPress={() => { onChange(o.id); setOpen(false); }} style={[styles.item, o.id === value && { backgroundColor: theme.accentSoft }]}>
              <View style={styles.flex}>
                <Text numberOfLines={1} style={[styles.value, { color: theme.text }]}>{o.label}</Text>
                {o.sub ? <Text numberOfLines={1} style={[styles.sub, { color: theme.muted }]}>{o.sub}</Text> : null}
              </View>
              {o.id === value ? <Ionicons name="checkmark" size={18} color={theme.ink} /> : null}
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" onPress={() => { setOpen(false); onCreate(); }} style={[styles.item, options.length > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.fill }]}>
            <Ionicons name="add" size={18} color={theme.ink} />
            <Text style={[styles.value, { color: theme.text }]}>{createLabel}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: { borderRadius: 24, padding: 16, marginBottom: 12 },
  label: { fontFamily: fonts.medium, fontSize: 12, marginBottom: 6 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12, borderWidth: 2 },
  value: { fontFamily: fonts.medium, fontSize: 15 },
  sub: { fontFamily: fonts.regular, fontSize: 12, marginTop: 1 },
  menu: { borderRadius: 18, marginTop: 8, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 12 },
});
