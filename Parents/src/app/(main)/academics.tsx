// Academics: report cards, exams, morning attendance and holiday work, per child.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AttendanceTab, HolidayTab, ResultsTab } from '@/components/child-school';
import ChildPhoto from '@/components/child-photo';
import { Icon, type IconName } from '@/components/icons';
import { PAD, Button, C, Card, Empty, ErrorText, Lead, Loading, Screen, nice } from '@/components/ui';
import { useChildren } from '@/hooks/use-children';
import { oneParam } from '@/lib/sections';
import { useSession } from '@/lib/session';

type Mode = 'results' | 'attendance' | 'holiday';
const MODES: { id: Mode; icon: IconName; label: 'results' | 'attendance' | 'holiday'; hint: 'resultsHint' | 'attendanceHint' | 'holidayHint' }[] = [
  { id: 'results', icon: 'book', label: 'results', hint: 'resultsHint' },
  { id: 'attendance', icon: 'check', label: 'attendance', hint: 'attendanceHint' },
  { id: 'holiday', icon: 'clock', label: 'holiday', hint: 'holidayHint' },
];

export default function AcademicsScreen() {
  const { t } = useSession();
  const asked = Number(oneParam(useLocalSearchParams<{ child?: string }>().child)) || 0;
  const { me, kids, error, refreshing, reload, refresh } = useChildren();
  const [picked, setPicked] = useState(asked);
  const [seenAsk, setSeenAsk] = useState(asked);
  const [mode, setMode] = useState<Mode>('results');
  const [nonce, setNonce] = useState(0);
  if (asked !== seenAsk) {
    setSeenAsk(asked);
    if (asked) setPicked(asked);
  }
  const id = kids.some((c) => c.id === picked) ? picked : (kids[0]?.id || 0);
  const hint = MODES.find((m) => m.id === mode)?.hint || 'resultsHint';

  const pull = async () => { await refresh(); setNonce((n) => n + 1); };

  return (
    <Screen title={t('academics')} back={false} menu>
      {!me && !error ? <Loading /> : (
        <ScrollView contentContainerStyle={st.wrap} showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} colors={[C.green]} />}>
          <Lead>{t('academicsLead')}</Lead>
          <ErrorText error={error} />
          {error && !me ? <Button kind="plain" label={t('retry')} onPress={reload} /> : null}
          {me && !kids.length && (
            <>
              <Card><Empty icon="user" hint={t('noChildrenHelp')}>{t('noChildren')}</Empty></Card>
              <Button kind="plain" icon="plus" label={t('missingChild')} onPress={() => router.push('/request')} />
            </>
          )}
          {kids.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.chips}>
              {kids.map((c) => {
                const on = c.id === id;
                return (
                  <Pressable key={c.id} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => setPicked(c.id)} style={[st.chip, on && st.chipOn]}>
                    <ChildPhoto child={c} size={28} />
                    <Text style={[st.chipTxt, on && st.chipTxtOn]} numberOfLines={1}>{nice(c.firstName)}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          {id > 0 && (
            <View style={st.modes}>
              {MODES.map((m) => {
                const on = mode === m.id;
                return (
                  <View key={m.id} style={st.modeWrap}>
                    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => setMode(m.id)} style={[st.mode, on && st.modeOn]}>
                      <Icon name={m.icon} size={20} color={on ? '#fff' : C.green} width={2.1} />
                      <Text style={[st.modeTxt, on && st.modeTxtOn]} numberOfLines={2}>{t(m.label)}</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
          {id > 0 && <Text style={st.hint}>{t(hint)}</Text>}
          {id > 0 && mode === 'results' && <ResultsTab key={`${id}-${nonce}-r`} childId={id} />}
          {id > 0 && mode === 'attendance' && <AttendanceTab key={`${id}-${nonce}-a`} childId={id} />}
          {id > 0 && mode === 'holiday' && <HolidayTab key={`${id}-${nonce}-h`} childId={id} />}
        </ScrollView>
      )}
    </Screen>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: PAD, paddingTop: 16, paddingBottom: 36, gap: 12 },
  chips: { gap: 8, paddingVertical: 2 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12, borderRadius: 22, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, maxWidth: 180 },
  chipOn: { backgroundColor: C.green, borderColor: C.green },
  chipTxt: { fontWeight: '800', color: C.text, fontSize: 14.5, flexShrink: 1 },
  chipTxtOn: { color: '#fff' },
  modes: { flexDirection: 'row', marginHorizontal: -4 },
  modeWrap: { width: '33.33%', paddingHorizontal: 4 },
  mode: { minHeight: 88, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 6, paddingVertical: 10 },
  modeOn: { backgroundColor: C.green, borderColor: C.green },
  modeTxt: { fontSize: 13, fontWeight: '800', color: C.text, textAlign: 'center' },
  modeTxtOn: { color: '#fff' },
  hint: { color: C.muted, fontSize: 14.5, lineHeight: 20 },
});
