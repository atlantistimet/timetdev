import { FiscalFlow } from '@/components/FiscalFlow';
import { useAuth } from '@/lib/auth';

/** Dati fiscali del venditore («Prima di vendere»). */
export default function FiscalProfileScreen() {
  const { session } = useAuth();
  return <FiscalFlow userId={session?.user.id ?? null} />;
}
