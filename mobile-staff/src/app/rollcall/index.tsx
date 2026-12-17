// Roll call: the classes of the school for today (morning, evening or night), which are taken and the counts.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Card, C, Choice, Empty, ErrorText, Loading, Pill, Screen, fmtDay, fmtTime } from '@/components/ui';
import { api } from '@/lib/api';

type Data = { day: string; session: string; sessions: Record<string, string>; canTake: boolean; why: string | null; onDuty: string[];
  classes: { id: number; label: string; students: number; taken: boolean; takenBy: string | null; takenAt: string | null; counts: Record<string, number> | null }[] };

export default function RollCall() {
  const [session, setSession] = useState('morning');
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try { setD(await api<Data>('GET', `/duty/rollcall?session=${session}`)); setError(''); } catch (e) { setError((e as Error).message); }
  }, [session]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const pull = async () => { setRefreshing(true); await load(); setRefreshing(false); };
  const classes = d ? d.classes.filter((c) => c.students > 0 || c.taken) : [];   // classes with no pupils are left out
  const done = classes.filter((c) => c.taken).length;
  return (
    <Screen title="Roll call" sub={d ? `${fmtDay(d.day)} · ${done} of ${classes.length} classes taken` : undefined} refreshing={refreshing} onRefresh={pull}>
      {d && <Choice value={session} onChange={(v) => { setD(null); setSession(v); }} options={Object.entries(d.sessions).map(([value, label]) => ({ value, label }))} />}
      <ErrorText error={error} />
      {d && !d.canTake && d.why ? <Card style={{ backgroundColor: C.amberSoft, borderColor: C.amberSoft }}><Text style={{ color: C.amber, fontWeight: '700' }}>{d.why}</Text></Card> : null}
      {d && d.onDuty.length > 0 && <Text style={st.muted}>On duty this week: {d.onDuty.join(', ')}</Text>}
      {!d ? (!error && <Loading />) : !classes.length ? <Card><Empty icon="users">No classes yet.</Empty></Card> : classes.map((c) => (
        <Card key={c.id} onPress={() => router.push({ pathname: '/rollcall/[id]', params: { id: String(c.id), session } })} label={`${c.label}, ${c.taken ? 'taken' : 'not taken'}`}>
          <View style={st.row}>
            <View style={{ flex: 1 }}>
              <Text style={st.title}>{c.label}</Text>
              <Text style={st.muted}>{c.students} pupils{c.taken ? `  ·  ${c.takenBy}, ${fmtTime(c.takenAt)}` : ''}</Text>
            </View>
            {c.taken ? <Pill tone="ok" label="Taken" /> : <Pill tone="warn" label="Not taken" />}
          </View>
          {c.counts ? <Text style={[st.muted, { marginTop: 6 }]}>Present {c.counts.P} · Absent {c.counts.A} · Late {c.counts.L} · Sick {c.counts.S} · Permission {c.counts.R}</Text> : null}
        </Card>
      ))}
    </Screen>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 17, fontWeight: '800', color: C.text },
  muted: { color: C.muted, lineHeight: 19 },
});
