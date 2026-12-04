import { View } from 'react-native';
import { ActiveCallBar } from '@/components/ActiveCallBar';
import { IncomingCallBanner } from '@/components/IncomingCallBanner';
import PublicProfile from '@/components/PublicProfile';
import { TabBar } from '@/components/TabBar';
import { useAuth } from '@/lib/auth';

// Profilo pubblico: timeet.world/<handle>, una sola rotta per tutti.
// Sta fuori dal gruppo (app) perché anche chi non è entrato lo vede (in sola lettura). Con due rotte allo stesso indirizzo,
// una dentro e una fuori da (app), Expo Router sceglie quella protetta e chi non è entrato finisce sul benvenuto
// (provato il 4 dicembre 2026). Per chi è entrato si aggiungono qui sopra la barra in basso e gli avvisi di chiamata,
// come nelle altre schermate dell'app.
export default function ProfileRoute() {
  const { session } = useAuth();
  return (
    <View style={{ flex: 1 }}>
      <PublicProfile />
      {session ? (
        <>
          <TabBar />
          <IncomingCallBanner />
          <ActiveCallBar />
        </>
      ) : null}
    </View>
  );
}
