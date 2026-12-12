// Talking to the Musabe system with the staff member's own account.
// - Address: EXPO_PUBLIC_API_URL (e.g. https://musabe.example.com) when set. While developing with Expo Go, the phone
//   reuses the computer address from the exp:// link and talks to the backend on port 4310 directly.
// - Sign-in: POST /api/mobile/login gives a token, kept in the phone's secure storage and sent as "Authorization: Bearer".
//   Every other call is the same /api route the website uses, with the same role rules.
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const DEV_PORT = 4310;
export function apiBase() {
  const env = process.env.EXPO_PUBLIC_API_URL;
  if (env) return `${env.replace(/\/$/, '')}/api`;
  const host = Platform.OS === 'web' ? 'localhost' : Constants.expoConfig?.hostUri?.split(':')[0] || 'localhost';
  return `http://${host}:${DEV_PORT}/api`;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const TOKEN = 'musabe_staff_token';
let token: string | null = null;
let onSignedOut: (() => void) | null = null;
export const setSignedOutHandler = (fn: (() => void) | null) => { onSignedOut = fn; };

export async function loadToken() {
  try { token = Platform.OS === 'web' ? globalThis.sessionStorage?.getItem(TOKEN) ?? null : await SecureStore.getItemAsync(TOKEN); } catch { token = null; }
  return token;
}
export async function saveToken(t: string | null) {
  token = t;
  try {
    if (Platform.OS === 'web') { if (t) globalThis.sessionStorage?.setItem(TOKEN, t); else globalThis.sessionStorage?.removeItem(TOKEN); }
    else if (t) await SecureStore.setItemAsync(TOKEN, t); else await SecureStore.deleteItemAsync(TOKEN);
  } catch { /* keeps working this session */ }
}

export async function api<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: object): Promise<T> {
  let res: Response;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    res = await fetch(`${apiBase()}${path}`, {
      method,
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    clearTimeout(timer);
  } catch {
    throw new ApiError(0, 'Could not reach the school system. Check the internet and try again.');
  }
  let data: { error?: string } = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/mobile/')) { await saveToken(null); onSignedOut?.(); }
    throw new ApiError(res.status, data.error || `Error ${res.status}`);
  }
  return data as T;
}

// ---------- What the server sends ----------
export type User = { id: number; fullName: string; username: string; role: string; roleLabel: string; school: { id: number; name: string; shortName: string; code: string } | null };
export type Me = { user: User; pages: Record<string, 'v' | 'f'> };
