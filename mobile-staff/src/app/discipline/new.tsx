// Report a discipline case: find the pupil, say what kind, how serious and what happened.
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, C, Card, Choice, Empty, ErrorText, Field, Loading, Screen, Section, nice, today } from '@/components/ui';
import { api } from '@/lib/api';

type Meta = { categories: Record<string, string>; severity: Record<string, string>; canReport: boolean };
type Pupil = { id: number; name: string; admissionNo: string; className: string };

export default function NewCase() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Pupil[] | null>(null);
  const [pupil, setPupil] = useState<Pupil | null>(null);
  const [day, setDay] = useState<'today' | 'yesterday'>('today');
  const [category, setCategory] = useState<string | null>(null);
  const [severity, setSeverity] = useState<string | null>(null);
  const [what, setWhat] = useState('');
  const [place, setPlace] = useState('');
  const [witnesses, setWitnesses] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  useEffect(() => { api<Meta>('GET', '/discipline/meta').then(setMeta).catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    if (pupil || q.trim().length < 2) return;
    const t = setTimeout(() => { api<{ pupils: Pupil[] }>('GET', `/discipline/pupils?q=${encodeURIComponent(q.trim())}`).then((r) => setFound(r.pupils)).catch((e) => setError(e.message)); }, 300);
    return () => clearTimeout(t);
  }, [q, pupil]);

  const happenedOn = () => {
    const t = today();
    if (day === 'today') return t;
    const x = new Date(`${t}T12:00:00`); x.setDate(x.getDate() - 1); return x.toISOString().slice(0, 10);
  };
  const send = async () => {
    setError('');
    if (!pupil) return setError('Choose the pupil.');
    if (!category) return setError('Choose what kind of case it is.');
    if (!severity) return setError('Choose how serious it is.');
    if (what.trim().length < 10) return setError('Write what happened (at least a short sentence).');
    setBusy(true);
    try {
      const r = await api<{ number: string }>('POST', '/discipline', { studentId: pupil.id, happenedOn: happenedOn(), category, severity, what: what.trim(), place: place.trim(), witnesses: witnesses.trim() });
      setDone(r.number);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  if (done) return (
    <Screen title="Case reported">
      <Card><Empty icon="check">{`Case ${done} is reported. The Discipline Master will look into it.`}</Empty></Card>
      <Button label="Back to the cases" onPress={() => router.back()} />
    </Screen>
  );
  if (!meta) return <Screen title="Report a case">{error ? <ErrorText error={error} /> : <Loading />}</Screen>;
  if (!meta.canReport) return <Screen title="Report a case"><Card><Empty icon="shield">Your account can only look at discipline cases.</Empty></Card></Screen>;
  return (
    <Screen title="Report a case">
      <Section>Pupil</Section>
      {pupil ? (
        <Card>
          <Text style={st.title}>{nice(pupil.name)}</Text>
          <Text style={st.muted}>{pupil.admissionNo}{pupil.className ? ` · ${pupil.className}` : ''}</Text>
          <Button kind="plain" label="Choose another pupil" onPress={() => { setPupil(null); setQ(''); }} />
        </Card>
      ) : (
        <>
          <Field label="Find the pupil" value={q} onChangeText={setQ} placeholder="Name or admission number" autoCorrect={false} autoCapitalize="characters" />
          {q.trim().length >= 2 && found && !found.length && <Text style={st.muted}>No pupil found.</Text>}
          {q.trim().length >= 2 && found?.map((p) => (
            <Card key={p.id} onPress={() => setPupil(p)} label={`Choose ${p.name}`} style={{ paddingVertical: 12 }}>
              <Text style={st.title}>{nice(p.name)}</Text>
              <Text style={st.muted}>{p.admissionNo}{p.className ? ` · ${p.className}` : ''}</Text>
            </Card>
          ))}
        </>
      )}
      <Section>When</Section>
      <Choice value={day} onChange={setDay} options={[{ value: 'today', label: 'Today' }, { value: 'yesterday', label: 'Yesterday' }]} />
      <Text style={st.muted}>For an older day, report it on the website.</Text>
      <Section>What kind</Section>
      <Choice value={category} onChange={setCategory} options={Object.entries(meta.categories).map(([value, label]) => ({ value, label }))} />
      <Section>How serious</Section>
      <Choice value={severity} onChange={setSeverity} options={Object.entries(meta.severity).map(([value, label]) => ({ value, label }))} />
      <Section>Details</Section>
      <Field label="What happened" value={what} onChangeText={setWhat} multiline maxLength={3000} placeholder="Say what the pupil did, in a few sentences." />
      <Field label="Where (optional)" value={place} onChangeText={setPlace} maxLength={120} placeholder="For example: dormitory, classroom, field" />
      <Field label="Witnesses (optional)" value={witnesses} onChangeText={setWitnesses} maxLength={1000} placeholder="Who saw it" />
      <ErrorText error={error} />
      <View style={{ height: 4 }} />
      <Button label="Report the case" onPress={send} busy={busy} />
    </Screen>
  );
}

const st = StyleSheet.create({
  title: { fontSize: 16.5, fontWeight: '800', color: C.text },
  muted: { color: C.muted, lineHeight: 19, marginTop: 2 },
});
