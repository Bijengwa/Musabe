// Start: the animated splash, then the home screen (signed in) or the sign-in screen.
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import AppSplash from '@/components/app-splash';
import { useSession } from '@/lib/session';

export default function Start() {
  const { ready, me } = useSession();
  const [shown, setShown] = useState(false);
  const done = useCallback(() => setShown(true), []);
  useEffect(() => { if (ready && shown) router.replace(me ? '/home' : '/login'); }, [ready, shown, me]);
  return <AppSplash variant="staff" onDone={done} totalMs={2600} />;
}
