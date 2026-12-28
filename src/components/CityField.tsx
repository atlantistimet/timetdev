import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { TextField } from '@/components/ui';
import { suggestCities, type CitySuggestion } from '@/lib/geo';
import { fonts, useTheme } from '@/theme';

/** Scelta guidata del comune (suggerimenti Photon / OpenStreetMap): serve il comune con le sue coordinate, non un testo libero. */
export function CityField({ label, value, onChange, hint }: { label: string; value: CitySuggestion | null; onChange: (c: CitySuggestion | null) => void; hint?: string }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [text, setText] = useState(value?.label ?? '');
  const [options, setOptions] = useState<CitySuggestion[]>([]);
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    if (!typing || text.trim().length < 3) {
      const reset = setTimeout(() => setOptions([]), 0);
      return () => clearTimeout(reset);
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      void suggestCities(text.trim(), ctl.signal).then((list) => {
        if (!ctl.signal.aborted) setOptions(list);
      });
    }, 450);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [typing, text]);

  return (
    <View>
      <TextField
        label={label}
        value={text}
        onChangeText={(x) => {
          setText(x);
          setTyping(true);
          // scrivere di nuovo annulla la scelta: il comune vale solo se scelto dall'elenco
          if (value) onChange(null);
        }}
        autoCorrect={false}
        hint={value ? undefined : hint}
        error={!value && text.trim().length > 0 && !typing ? t('address.pickCity') : null}
      />
      {typing && options.length > 0 ? (
        <View style={[styles.list, { backgroundColor: theme.surface, borderColor: theme.fill }]}>
          {options.map((o) => (
            <Pressable
              key={o.label + o.lat}
              accessibilityRole="button"
              onPress={() => {
                onChange(o);
                setText(o.label);
                setTyping(false);
                setOptions([]);
              }}
              style={styles.option}>
              <Text numberOfLines={1} style={[styles.optionText, { color: theme.text }]}>{o.label}</Text>
            </Pressable>
          ))}
          <Text style={[styles.credit, { color: theme.muted }]}>{t('address.credit')}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { borderWidth: 1, borderRadius: 16, marginTop: -4, marginBottom: 10, overflow: 'hidden' },
  option: { paddingHorizontal: 14, paddingVertical: 11 },
  optionText: { fontFamily: fonts.medium, fontSize: 15 },
  credit: { fontFamily: fonts.regular, fontSize: 11, paddingHorizontal: 14, paddingBottom: 8 },
});
