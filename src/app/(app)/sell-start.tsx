import { SellStart } from '@/components/SellStart';
import { useAuth } from '@/lib/auth';

/** Ingresso della registrazione venditore: «Cosa offri e a chi?», poi i dati fiscali. */
export default function SellStartScreen() {
  const { session } = useAuth();
  return <SellStart userId={session?.user.id ?? null} />;
}
