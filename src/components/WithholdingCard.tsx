import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { useAuth } from '@/lib/auth';
import { formatEuro } from '@/lib/booking';
import { loadBusinessPurchase, type BusinessPurchase } from '@/lib/business';
import { f24DueDate } from '@/lib/f24';
import { shareOrderSummary } from '@/lib/order-summary';
import { fonts, useTheme } from '@/theme';

/**
 * Dati per il documento di una prenotazione o di una chiamata. Al venditore: a chi intestare fattura o ricevuta e quanta
 * ritenuta trattiene il cliente. All'azienda: quanto versare, entro quando, e il «Riepilogo dell'ordine».
 */
export function WithholdingCard({ bookingId, callId, packageId }: { bookingId?: string; callId?: string; packageId?: string | null }) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const me = useAuth().session?.user.id;
  const [purchase, setPurchase] = useState<BusinessPurchase | null>(null);

  useEffect(() => {
    if (!me) return;
    let alive = true;
    (async () => {
      const p = await loadBusinessPurchase({ bookingId, callId, packageId }, me);
      if (alive) setPurchase(p);
    })();
    return () => {
      alive = false;
    };
  }, [bookingId, callId, packageId, me]);

  if (!purchase) return null;
  const p = purchase;
  const money = formatEuro(p.withholdingCents, i18n.language);
  const due = new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'long' }).format(f24DueDate(new Date(p.paidAt)));
  const seller = p.role === 'seller';

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: theme.muted }]}>{t('business.section')}</Text>
      <View style={[styles.card, { backgroundColor: theme.surface }]}>
        <View style={styles.head}>
          <Ionicons name={p.isBusiness ? 'business-outline' : 'person-outline'} size={20} color={theme.text} />
          <View style={styles.flex}>
            <Text style={[styles.title, { color: theme.text }]}>{p.billingName}</Text>
            <Text style={[styles.sub, { color: theme.muted }]}>{[t(`business.doc.${p.docRequest}`), p.vatNumber ? `${t('business.vat')} ${p.vatNumber}` : null, p.taxCode ? `${t('business.taxCode')} ${p.taxCode}` : null, p.sdiOrPec, p.address, p.email].filter(Boolean).join(' · ')}</Text>
          </View>
        </View>
        {p.withholdingCents > 0 ? (
          <View style={[styles.note, { backgroundColor: theme.accent }]}>
            <Text style={[styles.noteText, { color: theme.onAccent }]}>{seller ? t('business.sellerWithholding', { amount: money }) : t('business.clientWithholding', { amount: money, date: due })}</Text>
          </View>
        ) : null}
        {!seller && p.withholdingCents > 0 ? (
          <Pressable accessibilityRole="button" onPress={() => void shareOrderSummary(t, i18n.language, { bookingId, callId, packageId }, p)} style={[styles.btn, { backgroundColor: theme.ink }]}>
            <Ionicons name="document-text-outline" size={18} color="#FFFFFF" />
            <Text style={styles.btnText}>{t('business.summary.button')}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  label: { fontFamily: fonts.semibold, fontSize: 13, marginLeft: 6 },
  card: { borderRadius: 22, padding: 14, gap: 12 },
  head: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  title: { fontFamily: fonts.semibold, fontSize: 15 },
  sub: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  note: { borderRadius: 16, padding: 12 },
  noteText: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  btn: { height: 48, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnText: { color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 14 },
});
