// Duty report: the Teacher on Duty writes the day report (today or yesterday) until the Second Master has read it.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { Button, C, Card, Choice, Empty, ErrorText, Field, Loading, Screen, Section, fmtDay, fmtTime } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

type Report = { id: number; day: string; writer: string; writerId: number; fields: Record<string, string>; seenBy: string | null; seenAt: string | null; seenNote: string | null };
type Data = { today: string; fields: string[]; canWrite: boolean; reports: Report[] };
const LABEL: Record<string, string> = {
  arrival: 'Arrival and gate', assembly: 'Morning assembly', cleanliness: 'Cleanliness', meals: 'Meals', lessons: 'Lessons and teachers',
  discipline: 'Discipline', sick: 'Sick pupils', visitors: 'Visitors', evening: 'Evening and prep', remarks: 'Other remarks',
};
const yesterday = (t: string) => { const x = new Date(`${t}T12:00:00`); x.setDate(x.getDate() - 1); return x.toISOString().slice(0, 10); };

const ownOf = (x: Data, dd: string, id?: number) => x.reports.find((r) => r.day === dd && r.writerId === id);

export default function Duty() {
  const { me } = useSession();
  const meId = me?.user.id;
  const [d, setD] = useState<Data | null>(null);
  const [day, setDay] = useState<string>('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const x = await api<Data>('GET', '/duty/reports');
      const dd = day || x.today;
      setD(x); setDay(dd); setFields(ownOf(x, dd, meId)?.fields || {}); setError('');
    } catch (e) { setError((e as Error).message); }
  }, [day, meId]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const mine = d ? ownOf(d, day, meId) : undefined;

  const save = async () => {
    setError(''); setMsg('');
    if (!Object.values(fields).some((v) => v?.trim())) return setError('Write at least one part of the report.');
    setBusy(true);
    try { await api('PUT', '/duty/reports', { day, fields }); setMsg('The report is saved. The Second Master will read it.'); await load(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  if (!d) return <Screen title="Duty report">{error ? <ErrorText error={error} /> : <Loading />}</Screen>;
  const seen = mine?.seenAt ? mine : null;
  return (
    <Screen title="Duty report" sub={fmtDay(day)}>
      {d.canWrite ? (
        <>
          <Choice value={day} onChange={(v) => { setDay(v); setFields(ownOf(d, v, meId)?.fields || {}); }} options={[{ value: d.today, label: 'Today' }, { value: yesterday(d.today), label: 'Yesterday' }]} />
          {seen ? (
            <Card style={{ backgroundColor: C.okSoft, borderColor: C.okSoft }}>
              <Text style={{ color: C.ok, fontWeight: '700' }}>Read by {seen.seenBy}, {fmtTime(seen.seenAt)}. It cannot be changed now.</Text>
              {seen.seenNote ? <Text style={st.text}>{seen.seenNote}</Text> : null}
            </Card>
          ) : <Text style={st.muted}>{mine ? 'You can still change this report until the Second Master reads it.' : 'Fill in the parts that apply. Leave the rest empty.'}</Text>}
          {d.fields.map((k) => (
            <Field key={k} label={LABEL[k] || k} value={fields[k] || ''} editable={!seen} onChangeText={(v) => setFields((x) => ({ ...x, [k]: v }))} multiline maxLength={2000} />
          ))}
          <ErrorText error={error} />
          {msg ? <Text style={{ color: C.ok, fontWeight: '700' }}>{msg}</Text> : null}
          {!seen && <Button label="Save the report" onPress={save} busy={busy} />}
        </>
      ) : (
        <Card><Empty icon="clipboard">Only the Teacher on Duty of this week writes the duty report.</Empty></Card>
      )}
      <Section>Recent reports</Section>
      {!d.reports.length ? <Card><Empty>No reports in the last two weeks.</Empty></Card> : d.reports.slice(0, 14).map((r) => (
        <Card key={r.id}>
          <Text style={st.title}>{fmtDay(r.day)}</Text>
          <Text style={st.muted}>By {r.writer}{r.seenAt ? ` · read by ${r.seenBy}` : ' · not read yet'}</Text>
          {Object.entries(r.fields).map(([k, v]) => <Text key={k} style={st.text}><Text style={{ fontWeight: '800' }}>{LABEL[k] || k}: </Text>{v}</Text>)}
        </Card>
      ))}
    </Screen>
  );
}

const st = StyleSheet.create({
  title: { fontSize: 16, fontWeight: '800', color: C.text },
  muted: { color: C.muted, lineHeight: 19, marginTop: 2 },
  text: { color: C.text, lineHeight: 20, marginTop: 6 },
});
