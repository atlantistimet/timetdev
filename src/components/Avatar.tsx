import { Image, StyleSheet, Text, View } from 'react-native';
import { avatarUrl, logoUrl } from '@/lib/media';
import { initials } from '@/lib/public-profile';
import { fonts, pastelFor, useTheme } from '@/theme';

/** Foto profilo (o logo, con `logo`); senza immagine, iniziali su fondo pastello stabile. */
export function Avatar({ name, path, size = 44, seed, round, color, logo }: { name: string; path?: string | null; size?: number; seed?: string; round?: number; color?: string; logo?: boolean }) {
  const theme = useTheme();
  const uri = logo ? logoUrl(path) : avatarUrl(path);
  // il logo di un'attività è un quadrato con gli angoli arrotondati, la foto di una persona un cerchio
  const box = { width: size, height: size, borderRadius: round ?? (logo ? size * 0.28 : size / 2) };
  if (uri) return <Image accessibilityLabel={name} source={{ uri }} style={[box, { backgroundColor: theme.fill }]} />;
  return (
    <View style={[styles.box, box, { backgroundColor: color ?? pastelFor(seed ?? name) }]} accessibilityLabel={name}>
      <Text style={[styles.text, { fontSize: size * 0.38, color: theme.ink }]}>{initials(name)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center' },
  text: { fontFamily: fonts.semibold },
});
