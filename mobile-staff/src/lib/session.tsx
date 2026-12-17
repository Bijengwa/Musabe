// Who is signed in. Shared by every screen.
import { router } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { api, loadToken, saveToken, setSignedOutHandler, type Me } from './api';

type Session = {
  ready: boolean;
  me: Me | null;
  signIn: (username: string, password: string) => Promise<void>;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  can: (page: string, level?: 'v' | 'f') => boolean;
};

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<Me | null>(null);

  const refresh = useCallback(async () => { setMe(await api<Me>('GET', '/auth/me')); }, []);

  useEffect(() => {
    (async () => {
      if (await loadToken()) { try { await refresh(); } catch { await saveToken(null); } }
      setReady(true);
    })();
  }, [refresh]);

  useEffect(() => {
    setSignedOutHandler(() => { setMe(null); router.replace('/login'); });
    return () => setSignedOutHandler(null);
  }, []);

  const signIn = useCallback(async (username: string, password: string) => {
    const { token } = await api<{ token: string }>('POST', '/mobile/login', { username, password });
    await saveToken(token);
    await refresh();
  }, [refresh]);

  const signOut = useCallback(async () => {
    await api('POST', '/mobile/logout').catch(() => {});
    await saveToken(null);
    setMe(null);
    router.replace('/login');
  }, []);

  const can = useCallback((page: string, level: 'v' | 'f' = 'v') => { const a = me?.pages?.[page]; return !!a && (level === 'v' || a === 'f'); }, [me]);
  const value = useMemo(() => ({ ready, me, signIn, refresh, signOut, can }), [ready, me, signIn, refresh, signOut, can]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}
