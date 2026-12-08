// Signed-in shell. The drawer is the only menu: fees and academics first, then every other page.
import { Redirect } from 'expo-router';
import { Drawer } from 'expo-router/drawer';
import { View } from 'react-native';

import DrawerMenu from '@/components/drawer-menu';
import { C, Loading } from '@/components/ui';
import { useSession } from '@/lib/session';

export const unstable_settings = { anchor: 'home' };

export default function MainLayout() {
  const { ready, signedIn, t } = useSession();
  if (!ready) {
    return <View style={{ flex: 1, backgroundColor: C.bg }}><Loading /></View>;
  }
  if (!signedIn) return <Redirect href="/login" />;
  return (
    <Drawer
      backBehavior="initialRoute"
      drawerContent={(props) => <DrawerMenu {...props} />}
      screenOptions={{
        headerShown: false,
        drawerType: 'front',
        swipeEnabled: true,
        swipeEdgeWidth: 40,
        overlayColor: 'rgba(8,24,16,0.5)',
        overlayAccessibilityLabel: t('closeMenu'),
        drawerStyle: { width: 300, backgroundColor: '#ffffff' },
        sceneStyle: { backgroundColor: C.bg },
      }}
    >
      <Drawer.Screen name="home" options={{ title: t('tabHome') }} />
      <Drawer.Screen name="fees" options={{ title: t('fees') }} />
      <Drawer.Screen name="academics" options={{ title: t('academics') }} />
      <Drawer.Screen name="notices" options={{ title: t('notices') }} />
      <Drawer.Screen name="account" options={{ title: t('account') }} />
      <Drawer.Screen name="request" options={{ title: t('requestTitle') }} />
      <Drawer.Screen name="suggest" options={{ title: t('suggest') }} />
      <Drawer.Screen name="pick" options={{ title: t('chooseChild') }} />
      <Drawer.Screen name="child/[id]" options={{ title: t('myChildren') }} />
    </Drawer>
  );
}
