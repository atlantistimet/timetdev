// Aspetto della chiamata (disegno 1, 26 novembre): l'altra persona a tutto schermo, il tuo riquadro piccolo che si sposta e si aggancia
// all'angolo più vicino, contatore in una pillola in alto e comandi compatti in una barra di vetro scuro in basso.
// Qui non c'è nulla di LiveKit: telefono e web passano i loro video e i loro pulsanti.
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, PanResponder, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/Pressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/Avatar';
import { fonts, pastelFor, useTheme } from '@/theme';

const PIP_W = 84;
const PIP_H = 112;
const MARGIN = 12;
const PILL_H = 60; // altezza della pillola del contatore: il riquadro in alto a sinistra sta sotto
const NAME_H = 44;
const BAR_H = 66; // identica al menu in basso (TabBar): 306×66, cerchi da 54

type Corner = 'tr' | 'tl' | 'br' | 'bl';
type Point = { x: number; y: number };

/** Stato del gesto: vive fuori dal render perché il gesto lo aggiorna mentre si trascina. */
class DragState {
  spots: Record<Corner, Point> = { tr: { x: 0, y: 0 }, tl: { x: 0, y: 0 }, br: { x: 0, y: 0 }, bl: { x: 0, y: 0 } };
  last: Point = { x: 0, y: 0 };
  corner: Corner = 'tr';
  set(spots: Record<Corner, Point>, corner: Corner) {
    this.spots = spots;
    this.corner = corner;
    this.last = spots[corner];
  }
  land(corner: Corner, at: Point) {
    this.corner = corner;
    this.last = at;
  }
}

export type CallLayoutProps = {
  name?: string;
  seed?: string;
  avatarPath?: string | null;
  myName?: string;
  /** Video dell'altra persona (già pronto, a riempimento); null se non c'è. */
  remote: ReactNode;
  /** La tua anteprima; null = si mostrano le iniziali. */
  local: ReactNode;
  /** Scritta accanto al nome (es. «schermo di Marco» sul web). */
  status?: string;
  /** Pillola del contatore, in alto a sinistra. */
  timer?: ReactNode;
  /** Riquadro «l'altra persona non c'è», sotto il contatore. */
  waitCard?: ReactNode;
  chat?: ReactNode;
  chatOpen: boolean;
  /** Con la tastiera aperta in chat il video si nasconde. */
  hideVideo?: boolean;
  controls: ReactNode;
  /** Tasto «gira fotocamera» sopra il video, in alto a destra; assente = non si mostra. */
  onFlipCamera?: () => void;
};

type Tone = 'glass' | 'light' | 'accent' | 'danger';

/** Pulsante tondo della barra dei comandi. `light` = acceso/attivo (bianco), `glass` = normale. */
export function CallButton({ icon, label, onPress, tone = 'glass', wide, rotate }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; tone?: Tone; wide?: boolean; rotate?: boolean }) {
  const theme = useTheme();
  // come la barra del menu: capsula nera, icone nude e cerchio lime sul comando attivo (microfono spento, chat aperta); rosso per riagganciare
  const bg = tone === 'light' ? theme.accent : tone === 'danger' ? '#D93A3F' : 'transparent';
  const fg = tone === 'light' ? theme.ink : tone === 'accent' ? theme.accent : '#FFFFFF';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.btn, wide && styles.btnWide, { backgroundColor: bg }, tone === 'accent' && { borderWidth: 1.5, borderColor: theme.accent }]}>
      <Ionicons name={icon} size={22} color={fg} style={rotate ? { transform: [{ rotate: '135deg' }] } : undefined} />
    </Pressable>
  );
}

export function CallLayout({ name, seed, avatarPath, myName, remote, local, status, timer, waitCard, chat, chatOpen, hideVideo, controls, onFlipCamera }: CallLayoutProps) {
  const theme = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [corner, setCorner] = useState<Corner>('tr');

  const barBottom = Math.max(insets.bottom - 6, 16); // stessa posizione del menu
  const top = insets.top + 8;
  // spazio sotto il video occupato dalla barra dei comandi (solo quando il video è a tutto schermo)
  const reserve = chatOpen ? MARGIN : barBottom + BAR_H + MARGIN;
  const spots: Record<Corner, { x: number; y: number }> = {
    tr: { x: box.w - PIP_W - MARGIN, y: top },
    tl: { x: MARGIN, y: top + PILL_H },
    br: { x: box.w - PIP_W - MARGIN, y: box.h - reserve - PIP_H },
    bl: { x: MARGIN, y: box.h - reserve - PIP_H - NAME_H },
  };

  const [pos] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));
  // stato di lavoro del trascinamento, fuori dal render (il gesto lo legge e lo scrive mentre l'angolo cambia)
  const [drag] = useState(() => new DragState());
  useEffect(() => {
    drag.set(spots, corner);
    pos.setValue(spots[corner]);
    // `spots` si ricalcola da solo a ogni misura: basta riposizionare quando cambiano misure e angolo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.w, box.h, reserve, top, corner, pos, drag]);

  const [pan] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderMove: (_e, g) => pos.setValue({ x: drag.last.x + g.dx, y: drag.last.y + g.dy }),
      onPanResponderRelease: (_e, g) => {
        const x = drag.last.x + g.dx;
        const y = drag.last.y + g.dy;
        const all = drag.spots;
        let best: Corner = drag.corner;
        let bestD = Infinity;
        (Object.keys(all) as Corner[]).forEach((c) => {
          const d = (all[c].x - x) ** 2 + (all[c].y - y) ** 2;
          if (d < bestD) {
            bestD = d;
            best = c;
          }
        });
        drag.land(best, all[best]);
        Animated.spring(pos, { toValue: all[best], useNativeDriver: false, bounciness: 6 }).start();
        setCorner(best);
      },
    }),
  );

  const initials = (myName ?? '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const nameBottom = reserve;
  return (
    <View style={[styles.root, { backgroundColor: chatOpen ? theme.bg : theme.ink }]}>
      {hideVideo ? null : (
        <View
          onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
          style={[chatOpen ? [styles.videoSmall, { height: 270 + insets.top }] : StyleSheet.absoluteFill, { backgroundColor: pastelFor(seed ?? name) }]}
        >
          {remote}
          {!remote ? (
            <View style={styles.center}>
              <Avatar name={name ?? '?'} seed={seed} size={chatOpen ? 96 : 168} round={chatOpen ? 34 : 56} path={avatarPath} />
            </View>
          ) : null}
          <View pointerEvents="box-none" style={[styles.topStack, { top }]}>
            {timer}
            {waitCard}
          </View>
          <View pointerEvents="none" style={[styles.nameBox, { bottom: nameBottom }]}>
            <Text numberOfLines={1} style={[styles.name, { color: remote ? '#FFFFFF' : theme.ink }]}>{name}</Text>
            {status ? <Text style={[styles.status, { color: remote ? '#FFFFFF' : theme.ink }]}>{status}</Text> : null}
          </View>
          {onFlipCamera ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('calls.flipCamera')} onPress={onFlipCamera} style={[styles.flip, { top }]}>
              <Ionicons name="camera-reverse" size={22} color="#FFFFFF" />
            </Pressable>
          ) : null}
          <Animated.View {...pan.panHandlers} style={[styles.pip, { backgroundColor: theme.initials, transform: pos.getTranslateTransform() }]}>
            {local ?? <Text style={[styles.pipText, { color: theme.ink }]}>{initials}</Text>}
          </Animated.View>
        </View>
      )}
      {chat ? <View style={chatOpen ? styles.chatShown : styles.chatHidden}>{chat}</View> : null}
      <View style={chatOpen ? [styles.barFlow, { marginBottom: barBottom }] : [styles.barAbs, { bottom: barBottom }]}>
        <View style={[styles.bar, { backgroundColor: theme.ink }]}>{controls}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  videoSmall: { borderBottomLeftRadius: 32, borderBottomRightRadius: 32, overflow: 'hidden' },
  center: { ...StyleSheet.flatten(StyleSheet.absoluteFill), alignItems: 'center', justifyContent: 'center' },
  topStack: { position: 'absolute', left: MARGIN, gap: 8, alignItems: 'flex-start' },
  nameBox: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  name: { fontFamily: fonts.semibold, fontSize: 24, letterSpacing: -0.9, textAlign: 'center' },
  status: { fontFamily: fonts.medium, fontSize: 13 },
  pip: { position: 'absolute', left: 0, top: 0, width: PIP_W, height: PIP_H, borderRadius: 20, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.6)' },
  flip: { position: 'absolute', right: 16, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  pipText: { fontFamily: fonts.semibold, fontSize: 16 },
  chatShown: { flex: 1, padding: 8 },
  chatHidden: { display: 'none' },
  barAbs: { position: 'absolute', left: MARGIN, right: MARGIN, alignItems: 'center' },
  barFlow: { marginHorizontal: MARGIN, marginTop: 4, alignItems: 'center' },
  bar: { minWidth: 306, height: BAR_H, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: 6, padding: 6, shadowColor: '#151515', shadowOpacity: 0.18, shadowRadius: 15, shadowOffset: { width: 0, height: 10 }, elevation: 8 },
  btn: { width: 54, height: 54, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  btnWide: { width: 54 },
});
