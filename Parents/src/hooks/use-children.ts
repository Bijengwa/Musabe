// The signed-in parent's children, refreshed whenever the screen is shown again.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { api, type Me } from '@/lib/api';
import { useSession } from '@/lib/session';

export function useChildren() {
  const { t, setParent } = useSession();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const reload = useCallback(async () => {
    try {
      const d = await api<Me>('GET', '/me', undefined, t('netError'));
      setMe(d);
      setParent(d.parent);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [t, setParent]);

  useFocusEffect(useCallback(() => { reload(); }, [reload]));

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  return { me, kids: me?.children ?? [], error, refreshing, reload, refresh };
}
