import { Redirect, useLocalSearchParams } from 'expo-router';

// Vecchio indirizzo del profilo (timeet.world/u/<handle>): rimanda al nuovo, così i link già condivisi funzionano.
export default function OldProfileLink() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  return <Redirect href={handle ? { pathname: '/[handle]', params: { handle } } : '/'} />;
}
