import { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable } from '@/components/Pressable';
import { SheetModal } from '@/components/SheetModal';
import { formatEuro } from '@/lib/booking';
import { centsToEuroText, parseEuroToCents } from '@/lib/my-services';
import { FEE_VAT_RATE, FIXED_FEE_TIERS, PERCENT_FEE, feeBreakdown, priceForReceived, type FeeBreakdown, type FeeKind } from '@/lib/pricing';
import { fonts, radius, type, useTheme, type Theme } from '@/theme';

const SLIDER_MAX_CENTS = 50000;
const SLIDER_STEP_CENTS = 50;

type Props = {
  /** Prezzo scritto dal venditore, come testo ("100", "12,50"). */
  value: string;
  onChange: (text: string) => void;
  /** Aliquota IVA del venditore (0 se non applica IVA). */
  vatRatePct: number;
  kind?: Extract<FeeKind, 'booking' | 'package'>;
  isPro?: boolean;
  /** Nome del prezzo nella dicitura sotto il campo («Prezzo del blocco», «Prezzo all'ora»…). */
  label: string;
  /** Prezzo all'ora: il riquadro mostra il conto su un'ora. */
  perHour?: boolean;
};

/**
 * Campo del prezzo con il conto completo: cosa paga il cliente, la commissione di Timeet per il venditore,
 * l'importo incassato (imponibile e IVA da versare) e il calcolo inverso «Voglio incassare».
 */
export function PriceEditor({ value, onChange, vatRatePct, kind = 'booking', isPro = false, label, perHour = false }: Props) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const [mode, setMode] = useState<'price' | 'receive'>('price');
  const [receiveText, setReceiveText] = useState('');
  const [detailOpen, setDetailOpen] = useState(false);
  const eur = (c: number) => formatEuro(c, i18n.language);

  const priceCents = parseEuroToCents(value) ?? 0;
  const b = feeBreakdown({ priceCents, vatRatePct, kind, isPro });
  const shownCents = mode === 'price' ? priceCents : parseEuroToCents(receiveText) ?? 0;

  const setReceive = (text: string) => {
    setReceiveText(text);
    const target = parseEuroToCents(text);
    const p = target ? priceForReceived(target, vatRatePct, { kind, isPro }) : null;
    onChange(p ? centsToEuroText(p) : '');
  };
  const switchMode = (m: 'price' | 'receive') => {
    if (m === mode) return;
    if (m === 'receive') setReceiveText(priceCents ? centsToEuroText(b.sellerReceivesCents) : '');
    setMode(m);
  };
  const onText = (text: string) => (mode === 'price' ? onChange(text) : setReceive(text));
  const onSlide = (cents: number) => onText(cents ? centsToEuroText(cents) : '');

  const profile = vatRatePct > 0 ? t('price.profileVat', { rate: vatRatePct }) : t('price.profileNoVat');
  const caption = mode === 'price' ? `${vatRatePct > 0 ? t('price.vatIncluded', { label }) : label} · ${profile}` : `${t('price.receiveLabel')} · ${profile}`;
  const taxShare = b.sellerReceivesCents > 0 ? Math.max(0, Math.min(1, b.taxableAfterFeeCents / b.sellerReceivesCents)) : 1;

  return (
    <View style={styles.wrap}>
      <View style={[styles.seg, { backgroundColor: theme.fill }]} accessibilityRole="radiogroup">
        <SegButton theme={theme} on={mode === 'price'} icon="pricetag-outline" text={t('price.modePrice')} onPress={() => switchMode('price')} />
        <SegButton theme={theme} on={mode === 'receive'} icon="wallet-outline" text={t('price.modeReceive')} onPress={() => switchMode('receive')} />
      </View>

      <View style={[styles.hero, { backgroundColor: theme.surface }]}>
        <View style={styles.heroRow}>
          <TextInput
            value={mode === 'price' ? value : receiveText}
            onChangeText={onText}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={theme.muted}
            accessibilityLabel={mode === 'price' ? label : t('price.receiveLabel')}
            style={[styles.heroInput, { color: theme.text }]}
          />
          <Text style={[styles.heroEuro, { color: theme.muted }]}>{perHour ? '€/h' : '€'}</Text>
        </View>
        <PriceSlider theme={theme} cents={shownCents} onChange={onSlide} label={t('price.sliderLabel')} />
        <View style={styles.ends}>
          <Text style={[styles.endText, { color: theme.muted }]}>{eur(0)}</Text>
          <Text style={[styles.endText, { color: theme.muted }]}>{eur(SLIDER_MAX_CENTS)}</Text>
        </View>
        {mode === 'receive' ? (
          <View style={[styles.hint, { backgroundColor: theme.accentSoft }]}>
            <Text style={[styles.hintText, { color: theme.text }]} numberOfLines={1}>{t('price.publishAs')}</Text>
            <Text style={[styles.hintValue, { color: theme.text }]} numberOfLines={1}>{eur(priceCents)}</Text>
          </View>
        ) : null}
        <Text style={[styles.caption, { color: theme.muted }]}>{caption}</Text>
      </View>

      <Text style={[styles.sh, { color: theme.muted }]}>{perHour ? t('price.clientPaysHour') : t('price.clientPays')}</Text>
      <View style={[styles.card, { backgroundColor: theme.surface }]}>
        <Row theme={theme} label={t('price.servicePrice')} value={eur(b.priceCents)} />
        <Row theme={theme} label={t('price.timeetService')} value={eur(b.clientFeeCents)} line />
        <Row theme={theme} label={t('price.total')} value={eur(b.totalChargeCents)} line strong />
      </View>

      <Text style={[styles.sh, { color: theme.muted }]}>{t('price.yourFee')}</Text>
      <View style={[styles.card, { backgroundColor: theme.surface }]}>
        <Row theme={theme} label={b.sellerFixedCents > 0 ? t('price.feeLine') : t('price.feeLinePercent', { pct: PERCENT_FEE })} value={`− ${eur(b.sellerFeeCents)}`} />
        <Text style={[styles.sub, { color: theme.muted }]}>{b.vatDeductible ? t('price.feeVatDeductible', { vat: eur(b.sellerFeeVatCents) }) : t('price.feeVatNotDeductible')}</Text>
      </View>

      <View style={[styles.big, { backgroundColor: theme.accent }]}>
        <Text style={[styles.bigLabel, { color: theme.onAccent }]}>{t('price.received')}</Text>
        <Text style={[styles.bigValue, { color: theme.onAccent }]} numberOfLines={1} adjustsFontSizeToFit>{eur(b.sellerReceivesCents)}</Text>
        <View style={[styles.bar, { backgroundColor: 'rgba(21,21,21,0.15)' }]}>
          <View style={[styles.barFill, { backgroundColor: theme.ink, width: `${Math.round(taxShare * 100)}%` }]} />
        </View>
        <Legend color={theme.ink} label={t('price.taxable')} value={eur(b.taxableAfterFeeCents)} text={theme.onAccent} />
        <Legend color="rgba(21,21,21,0.2)" label={t('price.vatToPay')} value={eur(b.vatToPayCents)} text={theme.onAccent} />
      </View>

      <Note theme={theme} icon="receipt-outline" text={b.vatDeductible ? t('price.noteVat', { vat: eur(b.vatOnPriceCents), fee: eur(b.sellerFeeVatCents) }) : t('price.noteNoVat')} />
      <Note theme={theme} icon="card-outline" text={t('price.noteStripe')} />

      <Pressable accessibilityRole="button" onPress={() => setDetailOpen(true)} style={styles.link}>
        <Ionicons name="information-circle-outline" size={17} color={theme.text} />
        <Text style={[styles.linkText, { color: theme.text }]}>{t('price.howCalculated')}</Text>
      </Pressable>

      <FeeDetailSheet visible={detailOpen} onClose={() => setDetailOpen(false)} b={b} vatRatePct={vatRatePct} theme={theme} />
    </View>
  );
}

function SegButton({ theme, on, icon, text, onPress }: { theme: Theme; on: boolean; icon: keyof typeof Ionicons.glyphMap; text: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={onPress} style={[styles.segBtn, on && { backgroundColor: theme.primary }]}>
      <Ionicons name={icon} size={16} color={on ? theme.onPrimary : theme.muted} />
      <Text style={[styles.segText, { color: on ? theme.onPrimary : theme.muted }]} numberOfLines={1}>{text}</Text>
    </Pressable>
  );
}

function Row({ theme, label, value, line, strong }: { theme: Theme; label: string; value: string; line?: boolean; strong?: boolean }) {
  const font = strong ? fonts.semibold : fonts.medium;
  return (
    <View style={[styles.row, line && { borderTopWidth: 1, borderTopColor: theme.line }]}>
      <Text style={[styles.rowText, { color: theme.text, fontFamily: font, flexShrink: 1 }]} numberOfLines={1}>{label}</Text>
      <Text style={[styles.rowText, styles.num, { color: theme.text, fontFamily: font }]} numberOfLines={1}>{value}</Text>
    </View>
  );
}

function Legend({ color, label, value, text }: { color: string; label: string; value: string; text: string }) {
  return (
    <View style={styles.legend}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.legendText, { color: text, flex: 1 }]} numberOfLines={1}>{label}</Text>
      <Text style={[styles.legendText, styles.num, { color: text }]} numberOfLines={1}>{value}</Text>
    </View>
  );
}

function Note({ theme, icon, text }: { theme: Theme; icon: keyof typeof Ionicons.glyphMap; text: string }) {
  return (
    <View style={styles.note}>
      <Ionicons name={icon} size={15} color={theme.muted} style={{ marginTop: 1 }} />
      <Text style={[styles.noteText, { color: theme.muted }]}>{text}</Text>
    </View>
  );
}

/** Barra per alzare o abbassare l'importo trascinando: da 0 a 500 € a passi di 0,50 €. */
function PriceSlider({ theme, cents, onChange, label }: { theme: Theme; cents: number; onChange: (cents: number) => void; label: string }) {
  const [width, setWidth] = useState(0);
  const ratio = Math.max(0, Math.min(1, cents / SLIDER_MAX_CENTS));
  const pick = (e: GestureResponderEvent) => {
    if (width <= 0) return;
    const x = Math.max(0, Math.min(width, e.nativeEvent.locationX));
    onChange(Math.round(((x / width) * SLIDER_MAX_CENTS) / SLIDER_STEP_CENTS) * SLIDER_STEP_CENTS);
  };
  const nudge = (d: number) => onChange(Math.max(0, Math.min(SLIDER_MAX_CENTS, cents + d)));
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: SLIDER_MAX_CENTS / 100, now: Math.round(cents / 100) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => nudge(e.nativeEvent.actionName === 'increment' ? 500 : -500)}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={pick}
      onResponderMove={pick}
      style={styles.slider}
    >
      <View pointerEvents="none" style={[styles.track, { backgroundColor: theme.line }]}>
        <View style={[styles.trackFill, { backgroundColor: theme.ink, width: `${ratio * 100}%` }]} />
      </View>
      <View pointerEvents="none" style={[styles.thumb, { left: Math.max(0, ratio * width - 12), backgroundColor: theme.accent, borderColor: theme.ink }]} />
    </View>
  );
}

function FeeDetailSheet({ visible, onClose, b, vatRatePct, theme }: { visible: boolean; onClose: () => void; b: FeeBreakdown; vatRatePct: number; theme: Theme }) {
  const { t, i18n } = useTranslation();
  const eur = (c: number) => formatEuro(c, i18n.language);
  const tiers = FIXED_FEE_TIERS.map((x, i) => {
    const from = i === 0 ? 0 : FIXED_FEE_TIERS[i - 1].upToCents;
    return x.upToCents === Infinity ? t('price.tierOver', { from: eur(from), fee: eur(x.feeCents) }) : t('price.tierUpTo', { to: eur(x.upToCents), fee: x.feeCents ? eur(x.feeCents) : t('price.tierNone') });
  });
  return (
    <SheetModal visible={visible} onRequestClose={onClose}>
      <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel={t('common.close')} />
      <View style={[styles.sheet, { backgroundColor: theme.bg }]}>
        <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: 12 }}>
          <Text style={[type.section, { color: theme.text }]}>{t('price.detailTitle')}</Text>
          <View style={[styles.card, { backgroundColor: theme.surface }]}>
            <Row theme={theme} label={t('price.servicePrice')} value={eur(b.priceCents)} />
            {vatRatePct > 0 ? <Row theme={theme} label={t('price.detailTaxable')} value={eur(b.taxableCents)} line /> : null}
            {vatRatePct > 0 ? <Row theme={theme} label={t('price.detailVatOnPrice', { rate: vatRatePct })} value={eur(b.vatOnPriceCents)} line /> : null}
          </View>
          <View style={[styles.card, { backgroundColor: theme.surface }]}>
            <Row theme={theme} label={t('price.detailPercent', { pct: PERCENT_FEE })} value={eur(b.sellerPercentCents)} />
            <Row theme={theme} label={t('price.detailVatOnFee', { rate: FEE_VAT_RATE })} value={eur(b.sellerVatOnFeeCents)} line />
            <Row theme={theme} label={t('price.detailFixed')} value={eur(b.sellerFixedCents)} line />
            <Row theme={theme} label={t('price.detailFeeTotal')} value={eur(b.sellerFeeCents)} line strong />
            {b.vatDeductible ? <Row theme={theme} label={t('price.detailDeductible')} value={eur(b.sellerFeeVatCents)} line /> : null}
          </View>
          <Text style={[styles.noteText, { color: theme.muted }]}>{t('price.detailTiers', { tiers: tiers.join(' · ') })}</Text>
          <Text style={[styles.noteText, { color: theme.muted }]}>{b.vatDeductible ? t('price.detailVatExplain') : t('price.noteNoVat')}</Text>
          <Pressable accessibilityRole="button" onPress={onClose} style={[styles.close, { backgroundColor: theme.primary }]}>
            <Text style={[styles.closeText, { color: theme.onPrimary }]}>{t('common.close')}</Text>
          </Pressable>
        </ScrollView>
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 0 },
  seg: { flexDirection: 'row', borderRadius: radius.pill, padding: 4, gap: 4 },
  segBtn: { flex: 1, height: 40, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8 },
  segText: { fontFamily: fonts.medium, fontSize: 14 },
  hero: { borderRadius: radius.card, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 16, marginTop: 12 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroInput: { flex: 1, minWidth: 0, fontFamily: fonts.semibold, fontSize: 56, letterSpacing: -1, height: 72, padding: 0, fontVariant: ['tabular-nums'] },
  heroEuro: { fontFamily: fonts.semibold, fontSize: 28 },
  slider: { height: 32, justifyContent: 'center', marginTop: 6 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  trackFill: { height: 4 },
  thumb: { position: 'absolute', top: 4, width: 24, height: 24, borderRadius: 12, borderWidth: 2 },
  ends: { flexDirection: 'row', justifyContent: 'space-between' },
  endText: { fontFamily: fonts.medium, fontSize: 12 },
  hint: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, borderRadius: radius.field, paddingHorizontal: 14, paddingVertical: 10, marginTop: 12 },
  hintText: { ...type.small, flexShrink: 1 },
  hintValue: { fontFamily: fonts.semibold, fontSize: 14, fontVariant: ['tabular-nums'] },
  caption: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, marginTop: 12 },
  sh: { ...type.small, marginTop: 18, marginBottom: 8, marginHorizontal: 6 },
  card: { borderRadius: radius.card, paddingHorizontal: 18, paddingVertical: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 12 },
  rowText: { fontSize: 16 },
  num: { fontVariant: ['tabular-nums'] },
  sub: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, marginTop: -6, paddingBottom: 12 },
  big: { borderRadius: radius.card, paddingHorizontal: 18, paddingTop: 18, paddingBottom: 16, marginTop: 12 },
  bigLabel: { ...type.small },
  bigValue: { fontFamily: fonts.semibold, fontSize: 36, lineHeight: 42, letterSpacing: -0.8, fontVariant: ['tabular-nums'], marginTop: 4, marginBottom: 14 },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden' },
  barFill: { height: 6 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { ...type.small },
  note: { flexDirection: 'row', gap: 8, marginTop: 12, marginHorizontal: 6 },
  noteText: { flex: 1, fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
  link: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 44, marginTop: 8 },
  linkText: { ...type.small },
  sheet: { borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, padding: 20, paddingBottom: 36 },
  close: { height: 52, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  closeText: { fontFamily: fonts.semibold, fontSize: 16 },
});
