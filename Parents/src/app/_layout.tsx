import { Stack, router } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { routeOf } from '@/lib/push';
import { SessionProvider, useSession } from '@/lib/session';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // The still native splash hands over to the animated one in index.tsx as soon as the app is up.
  useEffect(() => { SplashScreen.hideAsync().catch(() => {}); }, []);
  return (
    <SessionProvider>
      <StatusBar style="light" />
      {Platform.OS !== 'web' && <AlertTaps />}
      <Stack screenOptions={{ headerShown: false, animation: 'fade' }} />
    </SessionProvider>
  );
}

// A tapped phone alert opens the child's page on the right tab (also when the tap started the app).
function AlertTaps() {
  const { ready, signedIn } = useSession();
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!ready || !signedIn || !last || last.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const to = routeOf(last.notification.request.content.data);
    if (to) router.push(to);
    Notifications.clearLastNotificationResponseAsync?.().catch(() => {});
  }, [ready, signedIn, last]);
  return null;
}
