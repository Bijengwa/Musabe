// School fees for every child. One tap from home or the drawer lands here.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { FeesTab } from '@/components/child-school';
import ChildPhoto from '@/components/child-photo';
import { PAD, Button, C, Card, Empty, ErrorText, Lead, Loading, Screen, nice, schoolColor } from '@/components/ui';
import { useChildren } from '@/hooks/use-children';
import type { Child } from '@/lib/api';
import { tsh } from '@/lib/i18n';
import { oneParam } from '@/lib/sections';
import { useSession } from '@/lib/session';

export default function FeesScreen() {
  const { t } = useSession();
  const asked = Number(oneParam(useLocalSearchParams<{ child?: string }>().child)) || 0;
  const { me, kids, error, refreshing, reload, refresh } = useChildren();
  const [picked, setPicked] = useState(asked);
  const [seenAsk, setSeenAsk] = useState(asked);
  const [nonce, setNonce] = useState(0);
  if (asked !== seenAsk) {
    setSeenAsk(asked);
    if (asked) setPicked(asked);
  }
  const id = kids.some((c) => c.id === picked) ? picked : (kids.find((c) => (c.feesDue || 0) > 0)?.id || kids[0]?.id || 0);
  // Keep the child first shown: after a payment and a refresh the page stays on that child, it does not jump to another.
  if (id && id !== picked) setPicked(id);

  const pull = async () => { await refresh(); setNonce((n) => n + 1); };

  return (
    <Screen title={t('fees')} back={false} menu>
      {!me && !error ? <Loading /> : (
        <ScrollView contentContainerStyle={st.wrap} showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} colors={[C.green]} />}>
          <Lead>{t('feesLead')}</Lead>
          <ErrorText error={error} />
          {error && !me ? <Button kind="plain" label={t('retry')} onPress={reload} /> : null}
          {me && !kids.length && (
            <>
              <Card><Empty icon="user" hint={t('noChildrenHelp')}>{t('noChildren')}</Empty></Card>
              <Button kind="plain" icon="plus" label={t('missingChild')} onPress={() => router.push('/request')} />
            </>
          )}
          {kids.length > 1 && kids.map((c) => <ChildRow key={c.id} c={c} on={c.id === id} onPress={() => setPicked(c.id)} />)}
          {id > 0 && kids.length === 1 && <Who c={kids[0]} />}
          {id > 0 && <FeesTab key={`${id}-${nonce}`} childId={id} />}
        </ScrollView>
      )}
    </Screen>
  );
}

function Who({ c }: { c: Child }) {
  return (
    <Card accent={schoolColor(c.school.code)}>
      <View style={st.who}>
        <ChildPhoto child={c} size={48} />
        <View style={{ flex: 1 }}>
          <Text style={st.name} numberOfLines={1}>{nice(c.fullName)}</Text>
          <Text style={st.meta} numberOfLines={1}>{[c.school.shortName, nice(c.class)].filter(Boolean).join('  ·  ')}</Text>
        </View>
      </View>
    </Card>
  );
}

function ChildRow({ c, on, onPress }: { c: Child; on: boolean; onPress: () => void }) {
  const due = c.feesDue || 0;
  const { t } = useSession();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress}>
      <Card accent={schoolColor(c.school.code)} style={on ? { borderColor: C.green, borderWidth: 2 } : undefined}>
        <View style={st.who}>
          <ChildPhoto child={c} size={46} />
          <View style={{ flex: 1 }}>
            <Text style={st.name} numberOfLines={2}>{nice(c.fullName)}</Text>
            <Text style={st.meta} numberOfLines={1}>{nice(c.class)}</Text>
          </View>
          <Text style={[st.due, { color: due > 0 ? C.red : C.green }]}>{due > 0 ? `TSh ${tsh(due)}` : t('feesPaid')}</Text>
        </View>
      </Card>
    </Pressable>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: PAD, paddingTop: 16, paddingBottom: 36, gap: 12 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontSize: 16.5, fontWeight: '800', color: C.text },
  meta: { color: C.muted, fontSize: 13.5, marginTop: 2 },
  due: { fontWeight: '800', fontSize: 14, textAlign: 'right', flexShrink: 0, maxWidth: 110 },
});
