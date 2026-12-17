// One class: tap each pupil's mark (everyone starts as Present on a new roll call), then save.
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, C, Card, ErrorText, Loading, Pill, Screen, fmtDay, fmtTime, nice } from '@/components/ui';
import { api } from '@/lib/api';

type Mark = 'P' | 'A' | 'L' | 'S' | 'R';
type Data = { class: { id: number; label: string }; day: string; session: string; statuses: Record<Mark, string>; canTake: boolean; why: string | null;
  rollCall: { takenBy: string; takenAt: string; updatedBy: string | null; updatedAt: string | null } | null;
  students: { id: number; admissionNo: string; name: string; moved: boolean; status: Mark | null; note: string; absentBefore: number }[] };
const ORDER: Mark[] = ['P', 'A', 'L', 'S', 'R'];
const COLOR: Record<Mark, [string, string]> = { P: [C.ok, C.okSoft], A: [C.red, C.redSoft], L: [C.amber, C.amberSoft], S: [C.blue, C.blueSoft], R: [C.muted, '#eef2f0'] };

export default function RollCallClass() {
  const { id, session = 'morning' } = useLocalSearchParams<{ id: string; session?: string }>();
  const [d, setD] = useState<Data | null>(null);
  const [marks, setMarks] = useState<Record<number, { status: Mark; note: string }>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');
  const load = useCallback(async () => {
    try {
      const x = await api<Data>('GET', `/duty/rollcall/class/${id}?session=${session}`);
      setD(x); setError('');
      setMarks(Object.fromEntries(x.students.filter((s) => !s.moved).map((s) => [s.id, { status: s.status || 'P', note: s.note || '' }])));
    } catch (e) { setError((e as Error).message); }
  }, [id, session]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const save = async () => {
    setBusy(true); setError(''); setSaved('');
    try {
      const r = await api<{ changed: number }>('PUT', `/duty/rollcall/class/${id}`, { session, marks: Object.entries(marks).map(([studentId, m]) => ({ studentId: Number(studentId), status: m.status, note: m.note })) });
      setSaved(`Saved (${r.changed} marks).`); await load();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  if (!d) return <Screen title="Roll call">{error ? <ErrorText error={error} /> : <Loading />}</Screen>;
  const n = (k: Mark) => Object.values(marks).filter((m) => m.status === k).length;
  const edit = d.canTake;
  return (
    <Screen title={d.class.label} sub={`${fmtDay(d.day)} · ${session[0].toUpperCase()}${session.slice(1)} roll call`}>
      {!edit && d.why ? <Card style={{ backgroundColor: C.amberSoft, borderColor: C.amberSoft }}><Text style={{ color: C.amber, fontWeight: '700' }}>{d.why}</Text></Card> : null}
      {d.rollCall ? <Text style={st.muted}>Taken by {d.rollCall.takenBy}, {fmtTime(d.rollCall.takenAt)}{d.rollCall.updatedBy ? `; changed by ${d.rollCall.updatedBy}` : ''}</Text> : <Text style={st.muted}>Not taken yet. Everyone starts as Present: tap the others.</Text>}
      <Text style={st.sum}>Present {n('P')} · Absent {n('A')} · Late {n('L')} · Sick {n('S')} · Permission {n('R')}</Text>
      {d.students.filter((s) => !s.moved).map((s) => {
        const m = marks[s.id];
        return (
          <Card key={s.id} style={{ paddingVertical: 12 }}>
            <View style={st.row}>
              <View style={{ flex: 1 }}>
                <Text style={st.name}>{nice(s.name)}</Text>
                <Text style={st.muted}>{s.admissionNo}</Text>
              </View>
              {s.absentBefore >= 2 ? <Pill tone="bad" label={`Absent ${s.absentBefore} days before`} /> : null}
            </View>
            <View style={st.marks}>
              {ORDER.map((k) => {
                const on = m?.status === k;
                return (
                  <Pressable key={k} disabled={!edit} onPress={() => setMarks((x) => ({ ...x, [s.id]: { ...x[s.id], status: k } }))} accessibilityRole="radio" accessibilityState={{ selected: on }}
                    accessibilityLabel={`${s.name}: ${d.statuses[k]}`} style={[st.mark, { borderColor: COLOR[k][0] }, on && { backgroundColor: COLOR[k][0] }]}>
                    <Text style={[st.markTxt, { color: on ? '#fff' : COLOR[k][0] }]}>{d.statuses[k]}</Text>
                  </Pressable>
                );
              })}
            </View>
            {m && m.status !== 'P' && edit ? (
              <TextInput value={m.note} onChangeText={(v) => setMarks((x) => ({ ...x, [s.id]: { ...x[s.id], note: v } }))} placeholder="Note (optional)" maxLength={200} style={st.note} accessibilityLabel={`Note for ${s.name}`} placeholderTextColor="#8a9a93" />
            ) : m?.note ? <Text style={st.muted}>{m.note}</Text> : null}
          </Card>
        );
      })}
      <ErrorText error={error} />
      {saved ? <Text style={{ color: C.ok, fontWeight: '700' }}>{saved}</Text> : null}
      {edit && <Button label={d.rollCall ? 'Save changes' : 'Save the roll call'} onPress={save} busy={busy} />}
      <Button kind="plain" label="Back to the classes" onPress={() => router.back()} />
    </Screen>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 16, fontWeight: '800', color: C.text },
  muted: { color: C.muted, lineHeight: 19 },
  sum: { color: C.text, fontWeight: '700' },
  marks: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  mark: { borderWidth: 1.5, borderRadius: 99, paddingHorizontal: 11, paddingVertical: 7, minHeight: 36, justifyContent: 'center' },
  markTxt: { fontWeight: '800', fontSize: 13 },
  note: { marginTop: 8, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, color: C.text },
});
