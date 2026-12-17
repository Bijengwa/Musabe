// Home: a greeting, then fees and academics in one tap, then each child.
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import ChildPhoto from '@/components/child-photo';
import { Icon } from '@/components/icons';
import { PAD, Button, C, Card, Empty, ErrorText, Loading, Pill, Screen, Section, nice, schoolColor } from '@/components/ui';
import { useChildren } from '@/hooks/use-children';
import type { Child } from '@/lib/api';
import { tsh } from '@/lib/i18n';
import { useSession } from '@/lib/session';

export default function Home() {
  const { t } = useSession();
  const { me, kids, error, refreshing, reload, refresh } = useChildren();
  const unread = kids.reduce((n, c) => n + c.unread, 0);
  const fees = kids.reduce((n, c) => n + (c.feesDue || 0), 0);
  const toPay = kids.reduce((n, c) => n + c.billsTotal, 0);
  const waiting = kids.reduce((n, c) => n + c.itemsWaiting, 0);
  const needs = fees > 0 || toPay > 0 || waiting > 0 || unread > 0;
  const only = kids.length === 1 ? kids[0].id : undefined;
  const name = me?.parent.fullName ? nice(me.parent.fullName.split(' ')[0]) : '';

  const groups: { code: string; name: string; kids: Child[] }[] = [];
  for (const c of kids) {
    const g = groups.find((x) => x.code === c.school.code);
    if (g) g.kids.push(c);
    else groups.push({ code: c.school.code, name: c.school.name, kids: [c] });
  }

  return (
    <Screen title={t('tabHome')} back={false} menu badge={unread}>
      {!me && !error ? <Loading /> : (
        <ScrollView contentContainerStyle={st.wrap} showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[C.green]} />}>
          <ErrorText error={error} />
          {error && !me ? <Button kind="plain" label={t('retry')} onPress={reload} /> : null}

          {me && (
            <LinearGradient colors={['#0f5a3a', '#1c7a4e']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={st.hello}>
              <Text style={st.hi}>{name ? t('hello', { name }) : t('helloNoName')}</Text>
              <Text style={st.sub}>{kids.length ? t('myChildren') : t('appName')}</Text>
            </LinearGradient>
          )}

          {me && kids.length > 0 && (
            <>
              <Section>{t('quickOpen')}</Section>
              <View style={st.heroRow}>
                <Pressable accessibilityRole="button" onPress={() => openFees(only)} style={({ pressed }) => [st.heroFee, pressed && st.pressed]}>
                  <View style={st.heroTop}><View style={st.heroIconFee}><Icon name="card" size={20} color={C.ink} /></View><Icon name="chev" size={18} color={C.ink} /></View>
                  <Text style={st.heroK}>{t('fees')}</Text>
                  <Text style={st.heroV} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7}>{fees > 0 ? `TSh ${tsh(fees)}` : t('noFeesDue')}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => openAcademics(only)} style={({ pressed }) => [st.heroAc, pressed && st.pressed]}>
                  <View style={st.heroTop}><View style={st.heroIconAc}><Icon name="book" size={20} color="#fff" /></View><Icon name="chev" size={18} color="#fff" /></View>
                  <Text style={st.heroKLight}>{t('academics')}</Text>
                  <Text style={st.heroSubLight} numberOfLines={2}>{t('academicsShort')}</Text>
                </Pressable>
              </View>
            </>
          )}

          {me && kids.length > 0 && !needs && (
            <View style={st.allGood}><Icon name="check" size={18} color={C.green} width={2.6} /><Text style={st.allGoodTxt}>{t('allGood')}</Text></View>
          )}
          {unread > 0 && (
            <Pressable accessibilityRole="button" onPress={() => router.push('/notices')}>
              <Pill tone="gold" icon="bell" label={`${t('statNew')}: ${unread}`} />
            </Pressable>
          )}

          {me && !kids.length && (
            <Card><Empty icon="user" hint={t('noChildrenHelp')}>{t('noChildren')}</Empty></Card>
          )}

          {groups.map((g) => (
            <View key={g.code} style={st.group}>
              <View style={st.schoolHead}>
                <View style={[st.dot, { backgroundColor: schoolColor(g.code) }]} />
                <Section>{g.name}</Section>
              </View>
              {g.kids.map((c) => <ChildCard key={c.id} c={c} solo={kids.length === 1} />)}
            </View>
          ))}

          {me && me.requestsPending > 0 && (
            <Pressable accessibilityRole="button" onPress={() => router.push('/request')}><Pill tone="warn" icon="clock" label={t('requestsWaiting', { n: me.requestsPending })} /></Pressable>
          )}
          {me && <Button kind="plain" icon="plus" label={t('missingChild')} onPress={() => router.push('/request')} />}
        </ScrollView>
      )}
    </Screen>
  );
}

function openFees(id?: number) {
  router.push(id ? { pathname: '/fees', params: { child: String(id) } } : '/fees');
}
function openAcademics(id?: number) {
  router.push(id ? { pathname: '/academics', params: { child: String(id) } } : '/academics');
}
function openChild(id: number) {
  router.push({ pathname: '/child/[id]', params: { id: String(id) } });
}

function ChildCard({ c, solo }: { c: Child; solo: boolean }) {
  const { t } = useSession();
  const left = c.status === 'left';
  const due = c.feesDue || 0;
  return (
    <Card accent={schoolColor(c.school.code)} style={left ? { opacity: 0.7 } : undefined}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('moreAbout')} onPress={() => openChild(c.id)} style={st.childTop}>
        <ChildPhoto child={c} size={58} />
        <View style={st.childInfo}>
          <Text style={st.childName} numberOfLines={2}>{nice(c.fullName)}</Text>
          <Text style={st.childMeta} numberOfLines={1}>{[nice(c.class), c.admissionNo].filter(Boolean).join('  ·  ')}</Text>
          <Text style={st.more}>{t('moreAbout')}</Text>
        </View>
        <Icon name="chev" size={20} color={C.muted} />
      </Pressable>
      {!solo && (
        <View style={st.minis}>
          <Pressable accessibilityRole="button" onPress={() => openFees(c.id)} style={st.miniFee}>
            <Icon name="card" size={18} color={C.amber} />
            <View style={{ flex: 1 }}>
              <Text style={st.miniK}>{t('fees')}</Text>
              {due > 0 ? <Text style={st.miniV} numberOfLines={1}>TSh {tsh(due)}</Text> : null}
            </View>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => openAcademics(c.id)} style={st.miniAc}>
            <Icon name="book" size={18} color={C.green} />
            <Text style={[st.miniK, { color: C.green }]}>{t('academics')}</Text>
          </Pressable>
        </View>
      )}
      <View style={st.tags}>
        {left && <Pill label={t('left')} />}
        {due > 0 && <Pill tone="bad" icon="card" label={t('feesToPay', { amount: tsh(due) })} />}
        {c.bills > 0 && <Pill tone="bad" icon="card" label={`TSh ${tsh(c.billsTotal)}`} />}
        {c.itemsWaiting > 0 && <Pill tone="warn" icon="box" label={t('itemsWaiting', { n: c.itemsWaiting })} />}
        {c.borrowed > 0 && <Pill icon="hand" label={t('borrowed', { n: c.borrowed })} />}
        {c.unread > 0 && <Pill tone="gold" icon="bell" label={t('unread', { n: c.unread })} />}
        {!left && !c.idCard && <Pill icon="info" label={t('idNotIssued')} />}
      </View>
    </Card>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: PAD, paddingTop: 16, paddingBottom: 36, gap: 14 },
  hello: { borderRadius: 22, padding: 18, gap: 4 },
  hi: { color: '#fff', fontSize: 26, fontWeight: '800', letterSpacing: -0.4 },
  sub: { color: 'rgba(255,255,255,0.82)', fontSize: 15 },
  heroRow: { flexDirection: 'row', gap: 10 },
  heroFee: { flex: 1, minHeight: 124, borderRadius: 20, backgroundColor: '#f0c14d', padding: 12, justifyContent: 'space-between' },
  heroAc: { flex: 1, minHeight: 124, borderRadius: 20, backgroundColor: C.green, padding: 12, justifyContent: 'space-between' },
  pressed: { opacity: 0.9, transform: [{ scale: 0.98 }] },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroIconFee: { width: 36, height: 36, borderRadius: 12, backgroundColor: 'rgba(61,44,6,0.12)', alignItems: 'center', justifyContent: 'center' },
  heroIconAc: { width: 36, height: 36, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  heroK: { color: C.ink, fontSize: 16, fontWeight: '800', marginTop: 10 },
  heroV: { color: C.ink, fontSize: 15, fontWeight: '700', lineHeight: 20 },
  heroKLight: { color: '#fff', fontSize: 16, fontWeight: '800', marginTop: 10 },
  heroSubLight: { color: 'rgba(255,255,255,0.88)', fontSize: 14, fontWeight: '600', lineHeight: 19 },
  allGood: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.okSoft, borderRadius: 16, padding: 12 },
  allGoodTxt: { flex: 1, color: C.green, fontWeight: '700', lineHeight: 20 },
  group: { gap: 10 },
  schoolHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  childTop: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  childInfo: { flex: 1, gap: 2 },
  childName: { fontSize: 18, fontWeight: '800', color: C.text, letterSpacing: -0.2 },
  childMeta: { color: C.muted, fontSize: 14.5 },
  more: { color: C.green, fontWeight: '700', fontSize: 13.5, marginTop: 2 },
  minis: { flexDirection: 'row', gap: 8, marginTop: 12 },
  miniFee: { flex: 1, minHeight: 52, borderRadius: 14, backgroundColor: C.goldSoft, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  miniAc: { flex: 1, minHeight: 52, borderRadius: 14, backgroundColor: C.okSoft, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  miniK: { color: C.amber, fontWeight: '800', fontSize: 14.5 },
  miniV: { color: C.ink, fontWeight: '700', fontSize: 12.5 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
});
