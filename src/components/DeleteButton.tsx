import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { Body, Button, Spacer } from '@/components/ui';
import { fonts, useTheme } from '@/theme';

/**
 * "Elimina" con conferma sulla stessa schermata. `count` dice quante prenotazioni future restano valide.
 * `quiet`: nei menu dal basso il primo passo è una scritta rossa invece del bottone (la conferma resta uguale).
 */
export function DeleteButton({ label, warning, loadCount, onConfirm, quiet }: { label: string; warning: string; loadCount: () => Promise<number>; onConfirm: () => Promise<void>; quiet?: boolean }) {
  const { t } = useTranslation();
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const theme = useTheme();

  if (count === null) {
    if (quiet) {
      return (
        <Pressable accessibilityRole="button" onPress={() => void loadCount().then(setCount)} style={styles.quiet}>
          <Text style={[styles.quietText, { color: theme.danger }]}>{label}</Text>
        </Pressable>
      );
    }
    return <Button title={label} variant="ghost" onPress={() => void loadCount().then(setCount)} />;
  }
  return (
    <>
      <Body>{warning}</Body>
      {count > 0 ? <Body muted>{t('delete.keepBookings', { count })}</Body> : <Body muted>{t('delete.noBookings')}</Body>}
      <Spacer size={8} />
      <Button
        title={t('delete.yes')}
        loading={busy}
        onPress={async () => {
          setBusy(true);
          await onConfirm();
          setBusy(false);
          setCount(null);
        }}
      />
      <Spacer size={8} />
      <Button title={t('common.cancel')} variant="ghost" onPress={() => setCount(null)} />
    </>
  );
}

const styles = StyleSheet.create({
  quiet: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  quietText: { fontFamily: fonts.semibold, fontSize: 15 },
});
