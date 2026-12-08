// One paper: type each pupil's marks question by question (or tick absent), save, then send for checking.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, C, Card, ErrorText, Field, Loading, Pill, Screen, nice } from '@/components/ui';
import { api } from '@/lib/api';
import { PAPER_STATUS } from '@/lib/papers';

type Data = { paper: { id: number; title: string; status: string; totalMarks: number; term: number; year: number; className: string; subject: string };
  questions: { sn: number; name: string; max: number }[];
  students: { id: number; name: string; admissionNo: string; marks: Record<string, number | null> | null; total: number | null; grade: string | null; absent: boolean }[];
  canEdit: boolean };
type Row = { marks: Record<string, string>; absent: boolean };
const toRow = (s: Data['students'][number]): Row => ({ absent: s.absent, marks: Object.fromEntries(Object.entries(s.marks || {}).map(([k, v]) => [k, v == null ? '' : String(v)])) });
const same = (a: Row, b: Row) => a.absent === b.absent && JSON.stringify(a.marks) === JSON.stringify(b.marks);

export default function PaperMarks() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<Data | null>(null);
  const [rows, setRows] = useState<Record<number, Row>>({});
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'send'>('');
  const load = useCallback(async () => {
    try { const x = await api<Data>('GET', `/academic/papers/${id}/marks`); setD(x); setRows(Object.fromEntries(x.students.map((s) => [s.id, toRow(s)]))); setError(''); }
    catch (e) { setError((e as Error).message); }
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const changed = useMemo(() => (d ? d.students.filter((s) => rows[s.id] && !same(rows[s.id], toRow(s))) : []), [d, rows]);
  const bad = (v: string, max: number) => v.trim() !== '' && (!/^\d+(\.\d{1,2})?$/.test(v.trim()) || Number(v) > max);

  const save = async () => {
    if (!d) return;
    setError(''); setMsg('');
    for (const s of changed) for (const qn of d.questions) if (!rows[s.id].absent && bad(rows[s.id].marks[qn.sn] ?? '', qn.max)) { setError(`${nice(s.name)}, Q${qn.sn}: write 0 to ${qn.max}.`); return; }
    setBusy('save');
    try {
      const body = changed.map((s) => rows[s.id].absent ? { studentId: s.id, absent: true }
        : { studentId: s.id, marks: Object.fromEntries(d.questions.map((qn) => [qn.sn, (rows[s.id].marks[qn.sn] ?? '').trim() === '' ? null : Number(rows[s.id].marks[qn.sn])])) });
      const r = await api<{ saved: number }>('PUT', `/academic/papers/${id}/marks`, { rows: body });
      setMsg(`Saved the marks of ${r.saved} pupils.`); await load();
    } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const send = async () => {
    setError(''); setMsg(''); setBusy('send');
    try { await api('POST', `/academic/papers/${id}/submit`); setMsg('Sent to the Academic Master for checking.'); await load(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };

  if (!d) return <Screen title="Exam marks">{error ? <ErrorText error={error} /> : <Loading />}</Screen>;
  const st0 = PAPER_STATUS[d.paper.status] || { label: d.paper.status, tone: 'muted' as const };
  const done = d.students.filter((s) => s.total != null || s.absent).length;
  const edit = d.canEdit && d.paper.status !== 'released';
  const shown = d.students.filter((s) => !q.trim() || `${s.name} ${s.admissionNo}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Screen title={`${d.paper.subject} · ${d.paper.className}`} sub={`${d.paper.title} · out of ${d.paper.totalMarks}`}>
      <View style={st.row}><Pill tone={st0.tone} label={st0.label} /><Text style={st.muted}>{done} of {d.students.length} pupils have marks</Text></View>
      {d.paper.status === 'submitted' && <Text style={st.muted}>Changing a mark now sends the paper back for checking again.</Text>}
      {d.students.length > 8 && <Field label="Find a pupil" value={q} onChangeText={setQ} placeholder="Name or admission number" autoCorrect={false} />}
      {shown.map((s) => {
        const r = rows[s.id] || { marks: {}, absent: false };
        const total = r.absent ? null : d.questions.reduce((t, qn) => t + (Number(r.marks[qn.sn]) || 0), 0);
        const set = (patch: Partial<Row>) => setRows((x) => ({ ...x, [s.id]: { ...r, ...patch } }));
        return (
          <Card key={s.id} style={{ paddingVertical: 12 }}>
            <View style={st.row}>
              <View style={{ flex: 1 }}>
                <Text style={st.name}>{nice(s.name)}</Text>
                <Text style={st.muted}>{s.admissionNo}{s.grade ? `  ·  grade ${s.grade}` : ''}</Text>
              </View>
              <Text style={st.total}>{r.absent ? 'ABS' : `${Math.round((total || 0) * 100) / 100}`}</Text>
            </View>
            {!r.absent && (
              <View style={st.qs}>
                {d.questions.map((qn) => {
                  const v = r.marks[qn.sn] ?? '';
                  return (
                    <View key={qn.sn} style={st.q}>
                      <Text style={st.qLabel}>{d.questions.length > 1 ? `Q${qn.sn}` : 'Marks'} /{qn.max}</Text>
                      <TextInput value={v} editable={edit} onChangeText={(t) => set({ marks: { ...r.marks, [qn.sn]: t.replace(',', '.') } })} keyboardType="decimal-pad" maxLength={6}
                        accessibilityLabel={`${s.name}, question ${qn.sn}, out of ${qn.max}`} style={[st.input, bad(v, qn.max) && { borderColor: C.red, backgroundColor: C.redSoft }]} />
                    </View>
                  );
                })}
              </View>
            )}
            {edit && (
              <Pressable onPress={() => set({ absent: !r.absent })} accessibilityRole="checkbox" accessibilityState={{ checked: r.absent }} style={st.abs} hitSlop={6}>
                <View style={[st.box, r.absent && { backgroundColor: C.red, borderColor: C.red }]}>{r.absent ? <Text style={{ color: '#fff', fontWeight: '900' }}>✓</Text> : null}</View>
                <Text style={st.muted}>Missed the paper (absent)</Text>
              </Pressable>
            )}
          </Card>
        );
      })}
      <ErrorText error={error} />
      {msg ? <Text style={{ color: C.ok, fontWeight: '700' }}>{msg}</Text> : null}
      {edit && <Button label={changed.length ? `Save ${changed.length} changed` : 'Nothing to save'} onPress={save} busy={busy === 'save'} disabled={!changed.length} />}
      {edit && ['draft', 'marks_pending'].includes(d.paper.status) && (
        <Button kind="plain" label="Send for checking" onPress={send} busy={busy === 'send'} disabled={!!changed.length || done < d.students.length} />
      )}
      {edit && done < d.students.length && <Text style={st.muted}>Every pupil needs marks or the absent tick before you send.</Text>}
    </Screen>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  name: { fontSize: 16, fontWeight: '800', color: C.text },
  muted: { color: C.muted, lineHeight: 19 },
  total: { fontSize: 18, fontWeight: '900', color: C.green, minWidth: 44, textAlign: 'right' },
  qs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  q: { width: 78, gap: 4 },
  qLabel: { color: C.muted, fontSize: 12, fontWeight: '700' },
  input: { borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 16, color: C.text, backgroundColor: '#fff', textAlign: 'center' },
  abs: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, minHeight: 32 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: C.muted, alignItems: 'center', justifyContent: 'center' },
});
