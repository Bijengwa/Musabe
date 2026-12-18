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
let pending: Promise<string | null> | null = null;
let posting: Promise<unknown> | null = null;   // a POST /push-token that has been sent and not answered yet
let round = 0;   // bumped at sign-out, so a registration that started before it never sends its address afterwards
export const pushToken = () => current;

// For sign-out: let a registration that is still running finish first (a few seconds at most), so the logout can
// turn that phone's address off. Without this, a slow POST /push-token could land after the logout and the phone
// would keep getting alerts for a parent who signed out.
export async function pushTokenForSignOut(waitMs = 4000): Promise<string | null> {
  const p = pending;
  round += 1;
  if (p) await Promise.race([p.catch(() => null), new Promise((r) => setTimeout(r, waitMs))]);
  // A POST that was already sent is always waited for (the request gives up by itself after 20 seconds), so the
  // logout reaches the server after the address was saved and turns it off; it never lands before the save.
  if (posting) await posting.catch(() => null);
  const token = current;
  current = null;
  return token;
}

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

export function registerPush(): Promise<string | null> {
  if (!pushSupported()) return Promise.resolve(null);
  const p = doRegister(round);
  pending = p;
  p.finally(() => { if (pending === p) pending = null; });
  return p;
}

async function doRegister(mine: number): Promise<string | null> {
  try {
    if (Platform.OS === 'android') {
      // eslint-disable-next-line import/namespace -- re-exported by expo-notifications (the types check it)
      await Notifications.setNotificationChannelAsync('default', { name: 'Musabe', importance: Notifications.AndroidImportance.HIGH, vibrationPattern: [0, 250, 250, 250], lightColor: '#0f5a3a' });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== 'granted') return null;
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: projectId() });
    if (mine !== round) return null;   // signed out meanwhile
    current = data;                     // known before the POST, so a sign-out during it still turns it off
    const post = api('POST', '/push-token', { token: data, platform: Platform.OS });
    posting = post;
    try { await post; } finally { if (posting === post) posting = null; }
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
