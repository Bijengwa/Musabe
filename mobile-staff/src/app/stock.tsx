// Stock levels: what each library or store has, with low and out-of-stock items first when asked.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { C, Card, Choice, Empty, ErrorText, Field, Loading, Pill, Screen } from '@/components/ui';
import { api } from '@/lib/api';

type Row = { schoolId: number; school: string; itemId: number; name: string; category: string | null; qty: number; reorder: number; owed: number; onTheWay: number; free: number; short: number; status: 'ok' | 'low' | 'out' };
type Data = { rows: Row[]; totals: { items: number; units: number; low: number; out: number; short: number } };
const TONE = { ok: 'ok', low: 'warn', out: 'bad' } as const;
const LABEL = { ok: 'OK', low: 'Low', out: 'Out of stock' };

export default function Stock() {
  const [status, setStatus] = useState<'' | 'low' | 'out'>('');
  const [q, setQ] = useState('');
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try { setD(await api<Data>('GET', `/stock${status ? `?status=${status}` : ''}`)); setError(''); } catch (e) { setError((e as Error).message); }
  }, [status]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const pull = async () => { setRefreshing(true); await load(); setRefreshing(false); };
  const t = q.trim().toLowerCase();
  const rows = (d?.rows || []).filter((r) => !t || `${r.name} ${r.category || ''} ${r.school}`.toLowerCase().includes(t));
  return (
    <Screen title="Stock levels" sub={d ? `${d.totals.items} items · ${d.totals.low} low · ${d.totals.out} out` : undefined} refreshing={refreshing} onRefresh={pull}>
      <Choice value={status} onChange={(v) => { setD(null); setStatus(v); }} options={[{ value: '', label: 'All' }, { value: 'low', label: 'Low or out' }, { value: 'out', label: 'Out of stock' }]} />
      <Field label="Find an item" value={q} onChangeText={setQ} placeholder="Item name" autoCorrect={false} />
      <ErrorText error={error} />
      {!d ? (!error && <Loading />) : !rows.length ? <Card><Empty icon="box">{t ? 'No item matches.' : 'No items here.'}</Empty></Card> : rows.slice(0, 200).map((r) => (
        <Card key={`${r.schoolId}:${r.itemId}`} style={{ paddingVertical: 12 }}>
          <View style={st.row}>
            <View style={{ flex: 1 }}>
              <Text style={st.title}>{r.name}</Text>
              <Text style={st.muted}>{r.school}{r.category ? ` · ${r.category.replace(/_/g, ' ')}` : ''}</Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              <Text style={st.qty}>{r.qty}</Text>
              <Pill tone={TONE[r.status]} label={LABEL[r.status]} />
            </View>
          </View>
          {(r.owed > 0 || r.onTheWay > 0) && (
            <Text style={st.muted}>{[r.owed ? `${r.owed} paid, not given` : '', r.onTheWay ? `${r.onTheWay} on the way` : '', r.short ? `short by ${r.short}` : ''].filter(Boolean).join(' · ')}</Text>
          )}
        </Card>
      ))}
      {rows.length > 200 && <Text style={st.muted}>Showing 200. Search to find others.</Text>}
    </Screen>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 16, fontWeight: '800', color: C.text },
  muted: { color: C.muted, lineHeight: 19, marginTop: 2 },
  qty: { fontSize: 20, fontWeight: '900', color: C.green },
});
