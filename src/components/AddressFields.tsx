import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { TextField } from '@/components/ui';
import { splitStreetNumber } from '@/lib/address';
import { suggestAddresses, type AddressSuggestion, type AddressValue } from '@/lib/geo';
import { fonts, useTheme } from '@/theme';

/**
 * Indirizzo in cinque campi (via, numero, CAP, città, provincia). Funziona con il riempimento automatico di iPhone, Android e browser:
 * se arriva «Via Roma 14» tutto nel campo via, il civico passa nel suo campo. Mentre si scrive la via compaiono i suggerimenti
 * di Photon (OpenStreetMap): sceglierne uno riempie tutti i campi. I suggerimenti sono un aiuto, si può sempre scrivere a mano.
 */
export function AddressFields({ value, onChange, error }: { value: AddressValue; onChange: (next: AddressValue) => void; error?: string | null }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const [options, setOptions] = useState<AddressSuggestion[]>([]);
  const lastLen = useRef(value.street.length);

  const set = (key: keyof AddressValue) => (text: string) => onChange({ ...value, [key]: text });

  // la via può arrivare con il civico attaccato (riempimento automatico o incolla): lo si sposta nel suo campo
  const setStreet = (text: string) => {
    const jumped = text.length - lastLen.current >= 6;
    lastLen.current = text.length;
    if (jumped) {
      const parts = splitStreetNumber(text);
      if (parts.number && !value.number) return onChange({ ...value, street: parts.street, number: parts.number });
    }
    onChange({ ...value, street: text });
  };

  const query = [value.street, value.number, value.city].filter(Boolean).join(' ').trim();
  useEffect(() => {
    if (!focused || value.street.trim().length < 4) {
      const reset = setTimeout(() => setOptions([]), 0);
      return () => clearTimeout(reset);
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      void suggestAddresses(query, ctl.signal).then((list) => {
        if (!ctl.signal.aborted) setOptions(list);
      });
    }, 450);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [focused, query, value.street]);

  const pick = (s: AddressSuggestion) => {
    lastLen.current = s.street.length;
    onChange({ street: s.street, number: s.number || value.number, postal_code: s.postal_code || value.postal_code, city: s.city, province: s.province || value.province });
    setOptions([]);
  };

  return (
    <View>
      <View style={styles.pair}>
        <View style={styles.flex}><TextField label={t('address.street')} value={value.street} onChangeText={setStreet} onFocus={() => setFocused(true)} onBlur={() => setTimeout(() => setFocused(false), 150)} autoComplete="address-line1" textContentType="streetAddressLine1" maxLength={80} /></View>
        <View style={styles.tiny}><TextField label={t('address.number')} value={value.number} onChangeText={set('number')} autoCapitalize="characters" maxLength={10} /></View>
      </View>
      {focused && options.length > 0 ? (
        <View style={[styles.list, { backgroundColor: theme.surface, borderColor: theme.fill }]}>
          {options.map((o) => (
            <Pressable key={o.label} accessibilityRole="button" onPress={() => pick(o)} style={styles.option}>
              <Text numberOfLines={1} style={[styles.optionText, { color: theme.text }]}>{o.label}</Text>
            </Pressable>
          ))}
          <Text style={[styles.credit, { color: theme.muted }]}>{t('address.credit')}</Text>
        </View>
      ) : null}
      <View style={styles.pair}>
        <View style={styles.small}><TextField label={t('address.postalCode')} value={value.postal_code} onChangeText={set('postal_code')} keyboardType="number-pad" maxLength={5} autoComplete="postal-code" textContentType="postalCode" /></View>
        <View style={styles.flex}><TextField label={t('address.city')} value={value.city} onChangeText={set('city')} autoComplete="postal-address-locality" textContentType="addressCity" maxLength={60} /></View>
        <View style={styles.tiny}><TextField label={t('address.province')} value={value.province} onChangeText={(x) => set('province')(x.toUpperCase())} autoCapitalize="characters" maxLength={2} autoComplete="postal-address-region" textContentType="addressState" /></View>
      </View>
      {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pair: { flexDirection: 'row', gap: 8 },
  small: { width: 92 },
  tiny: { width: 84 },
  list: { borderWidth: 1, borderRadius: 16, marginTop: -4, marginBottom: 10, overflow: 'hidden' },
  option: { paddingHorizontal: 14, paddingVertical: 11 },
  optionText: { fontFamily: fonts.medium, fontSize: 15 },
  credit: { fontFamily: fonts.regular, fontSize: 11, paddingHorizontal: 14, paddingBottom: 8 },
  error: { fontFamily: fonts.regular, fontSize: 13, marginTop: -2, marginBottom: 8 },
});
