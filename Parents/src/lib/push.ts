// Phone alerts (push notifications) for new school notices.
// After sign-in the app asks permission once, gets its Expo push address and gives it to the school system
// (POST /push-token). Signing out sends the address with the logout so that phone gets no more alerts.
// Needs a development or store build with an EAS project id (app.json extra.eas.projectId): Expo Go on Android and the
// web cannot get push addresses, so there the app simply works without alerts.
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { api } from './api';

let current: string | null = null;
export const pushToken = () => current;

export const projectId = (): string | undefined =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;

export function pushSupported() {
  if (Platform.OS === 'web' || !Device.isDevice) return false;
  if (Platform.OS === 'android' && Constants.executionEnvironment === 'storeClient') return false;   // Expo Go
  return !!projectId();
}

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldPlaySound: true, shouldSetBadge: true, shouldShowBanner: true, shouldShowList: true }),
  });
}

export async function registerPush(): Promise<string | null> {
  if (!pushSupported()) return null;
  try {
    if (Platform.OS === 'android') {
      // eslint-disable-next-line import/namespace -- re-exported by expo-notifications (the types check it)
      await Notifications.setNotificationChannelAsync('default', { name: 'Musabe', importance: Notifications.AndroidImportance.HIGH, vibrationPattern: [0, 250, 250, 250], lightColor: '#0f5a3a' });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== 'granted') return null;
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: projectId() });
    await api('POST', '/push-token', { token: data, platform: Platform.OS });
    current = data;
    return data;
  } catch {
    return null;   // alerts are a help, never a reason to stop the app
  }
}

// Where a tapped alert opens: the child's page, on the tab that fits the kind of notice.
export const TAB_OF: Record<string, string> = {
  receipt: 'receipts', given: 'receipts', issued: 'issued', returned: 'issued', calendar: 'calendar',
  report: 'results', holiday: 'holiday', absence: 'attendance', fees: 'fees',
};
export function routeOf(data: unknown): { pathname: '/child/[id]'; params: { id: string; tab?: string } } | null {
  const d = (data || {}) as { childId?: number; kind?: string };
  if (!d.childId) return null;
  const tab = TAB_OF[d.kind || ''];
  return { pathname: '/child/[id]', params: { id: String(d.childId), ...(tab ? { tab } : {}) } };
}
