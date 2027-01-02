import { Stack } from 'expo-router';
import { View } from 'react-native';
import { PushPromptHost } from '@/components/PushPrompt';
import { useAuth } from '@/lib/auth';
import { PUSH_SUPPORTED, usePushSync } from '@/lib/push';
import { ActiveCallBar } from '@/components/ActiveCallBar';
import { SessionRoomShell } from '@/components/SessionRoomBar';
import { IncomingCallBanner } from '@/components/IncomingCallBanner';
import { TabBar } from '@/components/TabBar';

// Senza questa impostazione, entrando da un indirizzo che non è dell'app (es. /terms-update) si apriva la prima schermata dichiarata sotto, cioè la chiamata.
export const unstable_settings = { initialRouteName: '(tabs)' };

// Registrazione del dispositivo, badge e tocco sulle notifiche: solo su iPhone e Android.
function PushSync() {
  const { session } = useAuth();
  usePushSync(session?.user.id ?? null);
  return null;
}

export default function AppLayout() {
  return (
    <View style={{ flex: 1 }}>
      <SessionRoomShell>
        <Stack screenOptions={{ headerShown: false, orientation: 'portrait', scrollEdgeEffects: { top: 'hidden', bottom: 'hidden', left: 'hidden', right: 'hidden' } }}>
          <Stack.Screen name="call/[id]" options={{ gestureEnabled: false, orientation: 'all' }} />
          <Stack.Screen name="room/[id]" options={{ gestureEnabled: false, orientation: 'all' }} />
        </Stack>
      </SessionRoomShell>
      <TabBar />
      <IncomingCallBanner />
      <ActiveCallBar />
      {PUSH_SUPPORTED ? <PushSync /> : null}
      {PUSH_SUPPORTED ? <PushPromptHost /> : null}
    </View>
  );
}
