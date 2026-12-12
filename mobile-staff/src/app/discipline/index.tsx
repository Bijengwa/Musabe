// Discipline: the open cases this account can see, and a button to report a new one.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, C, Card, Choice, Empty, ErrorText, Loading, Pill, Screen, fmtDay, nice } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

type Case = { id: number; number: string; student: string; admissionNo: string; className: string; happenedOn: string; place: string | null; categoryLabel: string;
  severity: string; severityLabel: string; what: string; reporter: string; mine: boolean; status: string; statusLabel: string; actionLabel: string | null; followDue: boolean };
type Data = { cases: Case[]; counts: { open: number; waiting: number; follow: number; month: number; serious: number } };
const SEV: Record<string, 'muted' | 'warn' | 'bad'> = { minor: 'muted', serious: 'warn', major: 'bad' };
const STAT: Record<string, 'warn' | 'info' | 'ok' | 'muted'> = { open: 'warn', waiting: 'info', decided: 'ok', closed: 'muted', dismissed: 'muted' };

export default function Discipline() {
  const { can } = useSession();
  const [status, setStatus] = useState<'active' | 'closed'>('active');
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try { setD(await api<Data>('GET', `/discipline?status=${status}`)); setError(''); } catch (e) { setError((e as Error).message); }
  }, [status]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const pull = async () => { setRefreshing(true); await load(); setRefreshing(false); };
  return (
    <Screen title="Discipline" sub={d ? `${d.counts.open} open · ${d.counts.waiting} with the Head · ${d.counts.month} this month` : undefined} refreshing={refreshing} onRefresh={pull}>
      {can('discipline', 'f') && <Button icon="plus" label="Report a case" onPress={() => router.push('/discipline/new')} />}
      <Choice value={status} onChange={(v) => { setD(null); setStatus(v); }} options={[{ value: 'active', label: 'Not finished' }, { value: 'closed', label: 'Closed' }]} />
      <ErrorText error={error} />
      {!d ? (!error && <Loading />) : !d.cases.length ? <Card><Empty icon="shield">{status === 'active' ? 'No open cases.' : 'No closed cases.'}</Empty></Card> : d.cases.slice(0, 100).map((c) => (
        <Card key={c.id}>
          <View style={st.row}>
            <View style={{ flex: 1 }}>
              <Text style={st.title}>{nice(c.student)}</Text>
              <Text style={st.muted}>{c.className} · {c.number}</Text>
            </View>
            <Pill tone={STAT[c.status] || 'muted'} label={c.statusLabel} />
          </View>
          <View style={[st.row, { marginTop: 8 }]}>
            <Pill tone={SEV[c.severity] || 'muted'} label={c.severityLabel} />
            <Text style={st.cat}>{c.categoryLabel}</Text>
          </View>
          <Text style={st.what} numberOfLines={3}>{c.what}</Text>
          <Text style={st.muted}>{fmtDay(c.happenedOn)}{c.place ? ` · ${c.place}` : ''} · reported by {c.mine ? 'you' : c.reporter}</Text>
          {c.actionLabel ? <Text style={[st.muted, { color: C.text }]}>Decision: {c.actionLabel}</Text> : null}
          {c.followDue ? <Text style={{ color: C.amber, fontWeight: '700' }}>Follow-up is due.</Text> : null}
        </Card>
      ))}
      {d && d.cases.length > 100 && <Text style={st.muted}>Showing the latest 100. See all on the website.</Text>}
    </Screen>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  title: { fontSize: 16.5, fontWeight: '800', color: C.text },
  cat: { color: C.text, fontWeight: '700' },
  what: { color: C.text, lineHeight: 20, marginTop: 8 },
  muted: { color: C.muted, lineHeight: 19, marginTop: 4 },
});
