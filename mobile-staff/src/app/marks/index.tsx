// Exam marks: the papers this account types marks for (a teacher sees only their own papers).
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { C, Card, Choice, Empty, ErrorText, Loading, Pill, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { PAPER_STATUS, type Paper } from '@/lib/papers';

export default function Papers() {
  const [papers, setPapers] = useState<Paper[] | null>(null);
  const [show, setShow] = useState<'open' | 'all'>('open');
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try { setPapers((await api<{ papers: Paper[] }>('GET', '/academic/papers')).papers); setError(''); } catch (e) { setError((e as Error).message); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const pull = async () => { setRefreshing(true); await load(); setRefreshing(false); };
  const list = (papers || []).filter((p) => show === 'all' || ['draft', 'marks_pending'].includes(p.status));
  return (
    <Screen title="Exam marks" sub={papers ? `${papers.length} papers` : undefined} refreshing={refreshing} onRefresh={pull}>
      <Choice value={show} onChange={setShow} options={[{ value: 'open', label: 'Still to type' }, { value: 'all', label: 'All papers' }]} />
      <ErrorText error={error} />
      {!papers ? (!error && <Loading />) : !list.length ? (
        <Card><Empty icon="edit">{show === 'open' ? 'No paper is waiting for marks. Pull down to check again.' : 'No exam papers for you yet. The Academic Master creates them.'}</Empty></Card>
      ) : list.map((p) => {
        const st0 = PAPER_STATUS[p.status] || { label: p.status, tone: 'muted' as const };
        return (
          <Card key={p.id} onPress={() => router.push({ pathname: '/marks/[id]', params: { id: String(p.id) } })} label={`${p.title}, ${p.subject}, ${p.className}`}>
            <View style={st.row}>
              <View style={{ flex: 1 }}>
                <Text style={st.title}>{p.subject} · {p.className}</Text>
                <Text style={st.muted}>{p.title}</Text>
                <Text style={st.muted}>Term {p.term}, {p.year} · out of {p.totalMarks}</Text>
              </View>
              <Pill tone={st0.tone} label={st0.label} />
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  title: { fontSize: 16.5, fontWeight: '800', color: C.text },
  muted: { color: C.muted, lineHeight: 19, marginTop: 2 },
});
