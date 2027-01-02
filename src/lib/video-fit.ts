import { useEffect, useState, type RefObject } from 'react';
import type { LayoutChangeEvent } from 'react-native';

type Dimensions = { width: number; height: number };

/**
 * Come riempire lo schermo con il video dell'altra persona. Un telefono manda un video verticale, un computer uno orizzontale:
 * con «cover» sempre, chi guarda vede un ingrandimento che taglia i lati. Qui si confronta la forma del video con quella dello
 * spazio disponibile: se sono simili si riempie (cover), se sono molto diverse si mostra tutto il video (contain), con le bande ai lati.
 */
const MAX_RATIO = 1.3;

export function useVideoFit(publication: { dimensions?: Dimensions | undefined } | null | undefined, element?: RefObject<{ videoWidth: number; videoHeight: number } | null>): { fit: 'cover' | 'contain'; onLayout: (e: LayoutChangeEvent) => void } {
  const [box, setBox] = useState<Dimensions | null>(null);
  const [dim, setDim] = useState<Dimensions | null>(null);
  // le dimensioni arrivano con i primi fotogrammi e cambiano se l'altra persona ruota il telefono: si rileggono ogni secondo
  useEffect(() => {
    const read = () => {
      // sul web la misura più affidabile è quella del video che si sta guardando: cambia subito se l'altra persona ruota il telefono
      const el = element?.current;
      const d = el && el.videoWidth > 0 ? { width: el.videoWidth, height: el.videoHeight } : publication?.dimensions;
      if (!d || !d.width || !d.height) return;
      setDim((prev) => (prev && prev.width === d.width && prev.height === d.height ? prev : { width: d.width, height: d.height }));
    };
    const timer = setInterval(read, 1000);
    const first = setTimeout(read, 0);
    return () => {
      clearInterval(timer);
      clearTimeout(first);
    };
  }, [publication, element]);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBox((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
  };
  if (!box || !dim || box.height === 0 || dim.height === 0) return { fit: 'cover', onLayout };
  const ratio = dim.width / dim.height / (box.width / box.height);
  return { fit: ratio > MAX_RATIO || ratio < 1 / MAX_RATIO ? 'contain' : 'cover', onLayout };
}
