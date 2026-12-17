// Choose which child a drawer item (calendar, receipts, ...) should open.
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import ChildPhoto from '@/components/child-photo';
import { Icon } from '@/components/icons';
import { PAD, Button, C, Card, Empty, ErrorText, Lead, Loading, Screen, Section, nice, schoolColor } from '@/components/ui';
import { useChildren } from '@/hooks/use-children';
import { isChildTab, oneParam, SECTION_META, type ChildTab } from '@/lib/sections';
import { useSession } from '@/lib/session';

export default function PickChild() {
  const { t } = useSession();
  const raw = oneParam(useLocalSearchParams<{ tab?: string }>().tab);
  const tab: ChildTab = isChildTab(raw) ? raw : 'overview';
  const { me, kids, error, reload } = useChildren();

  // Only while this screen is shown: a list that arrives after the parent has moved on must not pull them back here.
  useFocusEffect(useCallback(() => {
    const list = me?.children ?? [];
    if (list.length !== 1) return;
    router.replace({ pathname: '/child/[id]', params: { id: String(list[0].id), tab } });
  }, [me, tab]));

  const waiting = !me || kids.length === 1;
  return (
    <Screen title={t(tab)} menu back>
      {waiting && !error ? <Loading /> : (
        <ScrollView contentContainerStyle={st.wrap}>
          <Lead>{t(SECTION_META[tab].hint)}</Lead>
          <ErrorText error={error} />
          {error && !me ? <Button kind="plain" label={t('retry')} onPress={reload} /> : null}
          {me && !kids.length && (
            <>
              <Card><Empty icon="user" hint={t('noChildrenHelp')}>{t('noChildren')}</Empty></Card>
              <Button kind="plain" icon="plus" label={t('missingChild')} onPress={() => router.push('/request')} />
            </>
          )}
          {kids.length > 1 && (
            <>
              <Section>{t('chooseChild')}</Section>
              <Text style={st.hint}>{t('chooseChildHint')}</Text>
              {kids.map((c) => (
                <Pressable key={c.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/child/[id]', params: { id: String(c.id), tab } })}>
                  <Card accent={schoolColor(c.school.code)}>
                    <View style={st.row}>
                      <ChildPhoto child={c} size={52} />
                      <View style={{ flex: 1 }}>
                        <Text style={st.name} numberOfLines={2}>{nice(c.fullName)}</Text>
                        <Text style={st.meta} numberOfLines={1}>{[c.school.shortName, nice(c.class)].filter(Boolean).join('  ·  ')}</Text>
                      </View>
                      <Icon name="chev" size={20} color={C.muted} />
                    </View>
                  </Card>
                </Pressable>
              ))}
            </>
          )}
        </ScrollView>
      )}
    </Screen>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: PAD, paddingTop: 16, paddingBottom: 36, gap: 12 },
  hint: { color: C.muted, fontSize: 14.5, lineHeight: 20, marginTop: -6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontSize: 17, fontWeight: '800', color: C.text },
  meta: { color: C.muted, fontSize: 14, marginTop: 2 },
});
