// Notifications: the same list as the bell on the website. Opening it marks everything as seen.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { C, Card, Empty, ErrorText, Loading, Screen, fmtTime } from '@/components/ui';
import { api } from '@/lib/api';

type Item = { id: number; at: string; summary: string; school: string | null; by: string | null; byRole: string | null; unread: boolean };

export default function Notifications() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try {
      const r = await api<{ items: Item[] }>('GET', '/notifications');
      setItems(r.items); setError('');
      if (r.items.some((i) => i.unread)) api('POST', '/notifications/seen').catch(() => {});
    } catch (e) { setError((e as Error).message); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const pull = async () => { setRefreshing(true); await load(); setRefreshing(false); };
  return (
    <Screen title="Notifications" sub="The latest 30" refreshing={refreshing} onRefresh={pull}>
      <ErrorText error={error} />
      {!items ? (!error && <Loading />) : !items.length ? <Card><Empty icon="bell">Nothing yet. What others do that concerns you shows here.</Empty></Card> : items.map((n) => (
        <Card key={n.id} style={[{ paddingVertical: 12 }, n.unread && { borderColor: C.teal, backgroundColor: C.tealSoft }]}>
          <View style={st.row}>
            {n.unread ? <View style={st.dot} accessibilityLabel="New" /> : null}
            <Text style={st.text}>{n.summary}</Text>
          </View>
          <Text style={st.muted}>{fmtTime(n.at)}{n.by ? ` · ${n.by}` : ''}{n.byRole ? `, ${n.byRole}` : ''}{n.school ? ` · ${n.school}` : ''}</Text>
        </Card>
      ))}
    </Screen>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: C.teal, marginTop: 6 },
  text: { flex: 1, color: C.text, lineHeight: 20, fontWeight: '600' },
  muted: { color: C.muted, lineHeight: 19, marginTop: 4 },
});
