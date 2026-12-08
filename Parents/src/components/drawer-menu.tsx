// The sidebar. Fees and academics sit at the top; every other parent page is a row below them.
import { Image } from 'expo-image';
import { router, useGlobalSearchParams, usePathname, type Href } from 'expo-router';
import { useDrawerStatus, type DrawerContentComponentProps } from 'expo-router/drawer';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/icons';
import { ConfirmSheet, C, Choice, nice } from '@/components/ui';
import { api, type Me } from '@/lib/api';
import type { Lang } from '@/lib/i18n';
import { DRAWER_CHILD_TABS, isChildTab, oneParam, SECTION_META, type ChildTab } from '@/lib/sections';
import { useSession } from '@/lib/session';

const LOGO = require('../../assets/images/musabe-logo.png');
const pretty = (p = '') => p.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3');

export default function DrawerMenu({ navigation }: DrawerContentComponentProps) {
  const { t, lang, setLang, parent, setParent, signOut } = useSession();
  const path = usePathname();
  const params = useGlobalSearchParams<{ tab?: string }>();
  const status = useDrawerStatus();
  const inset = useSafeAreaInsets();
  const [unread, setUnread] = useState(0);
  const [asking, setAsking] = useState(false);
  const openTab = path === '/pick' ? oneParam(params.tab) : undefined;

  useEffect(() => {
    let live = true;
    api<Me>('GET', '/me', undefined, t('netError')).then((d) => {
      if (!live) return;
      setParent(d.parent);
      setUnread(d.children.reduce((n, c) => n + c.unread, 0));
    }).catch(() => {});
    return () => { live = false; };
  }, [status, t, setParent]);

  const go = (href: Href) => {
    router.navigate(href);
    navigation.closeDrawer();
  };
  const goTab = (tab: ChildTab) => go({ pathname: '/pick', params: { tab } });

  return (
    <View style={st.wrap} accessibilityLabel={t('menu')}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: Math.max(inset.bottom, 16) + 8 }}>
        <View style={[st.head, { paddingTop: inset.top + 18 }]}>
          <View style={st.brand}>
            <View style={st.logoBox}><Image source={LOGO} style={st.logo} contentFit="contain" /></View>
            <Text style={st.brandTxt}>{t('appName')}</Text>
          </View>
          <Text style={st.kicker}>{t('signedInAs')}</Text>
          <Text style={st.name} numberOfLines={2}>{parent?.fullName ? nice(parent.fullName) : t('helloNoName')}</Text>
          {parent?.phone ? <Text style={st.phone}>{pretty(parent.phone)}</Text> : null}
        </View>

        <View style={st.body}>
          <Pressable onPress={() => go('/fees')} accessibilityRole="button" accessibilityState={{ selected: path === '/fees' }}
            style={[st.feature, st.featureFee, path === '/fees' && st.featureFeeOn]}>
            <View style={[st.featureIcon, { backgroundColor: '#fff' }]}><Icon name="card" size={22} color={C.amber} /></View>
            <View style={st.featureTxt}>
              <Text style={st.featureTitle}>{t('fees')}</Text>
              <Text style={st.featureHint}>{t('feesHint')}</Text>
            </View>
            <Icon name="chev" size={18} color={C.amber} />
          </Pressable>

          <Pressable onPress={() => go('/academics')} accessibilityRole="button" accessibilityState={{ selected: path === '/academics' }}
            style={[st.feature, st.featureAc, path === '/academics' && st.featureAcOn]}>
            <View style={[st.featureIcon, { backgroundColor: path === '/academics' ? 'rgba(255,255,255,0.18)' : '#fff' }]}><Icon name="book" size={22} color={path === '/academics' ? '#fff' : C.green} /></View>
            <View style={st.featureTxt}>
              <Text style={[st.featureTitle, path === '/academics' && st.onLight]}>{t('academics')}</Text>
              <Text style={[st.featureHint, path === '/academics' && st.onLightSoft]}>{t('academicsHint')}</Text>
            </View>
            <Icon name="chev" size={18} color={path === '/academics' ? '#fff' : C.green} />
          </Pressable>

          <Text style={st.group}>{t('drawerEveryday')}</Text>
          <Row icon="home" label={t('tabHome')} on={path === '/home'} onPress={() => go('/home')} />
          <Row icon="bell" label={t('notices')} badge={unread} on={path === '/notices'} onPress={() => go('/notices')} />

          <Text style={st.group}>{t('drawerChildPages')}</Text>
          {DRAWER_CHILD_TABS.map((tab) => (
            <Row key={tab} icon={SECTION_META[tab].icon} label={t(tab)} on={isChildTab(openTab) && openTab === tab} onPress={() => goTab(tab)} />
          ))}

          <Text style={st.group}>{t('account')}</Text>
          <Row icon="plus" label={t('missingChild')} on={path === '/request'} onPress={() => go('/request')} />
          <Row icon="user" label={t('tabAccount')} on={path === '/account'} onPress={() => go('/account')} />

          <Text style={st.group}>{t('language')}</Text>
          <Choice<Lang> value={lang} onChange={setLang} options={[{ value: 'sw', label: 'Kiswahili' }, { value: 'en', label: 'English' }]} />

          <Pressable onPress={() => setAsking(true)} accessibilityRole="button" style={st.signOut}>
            <Icon name="logout" size={18} color={C.red} />
            <Text style={st.signOutTxt}>{t('signOut')}</Text>
          </Pressable>
        </View>
      </ScrollView>
      <ConfirmSheet visible={asking} title={t('signOut')} message={t('signOutAsk')} confirmLabel={t('signOut')} cancelLabel={t('cancel')}
        onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); navigation.closeDrawer(); signOut(); }} />
    </View>
  );
}

function Row({ icon, label, on, badge = 0, onPress }: { icon: IconName; label: string; on: boolean; badge?: number; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} style={[st.row, on && st.rowOn]}>
      <Icon name={icon} size={20} color={on ? C.green : C.muted} width={2} />
      <Text style={[st.rowTxt, on && st.rowTxtOn]} numberOfLines={1}>{label}</Text>
      {badge > 0 ? <View style={st.badge}><Text style={st.badgeTxt}>{badge > 9 ? '9+' : badge}</Text></View> : <Icon name="chev" size={16} color={C.line} />}
    </Pressable>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#f6f3ec' },
  head: { backgroundColor: C.green, paddingHorizontal: 18, paddingBottom: 20, gap: 2 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  logoBox: { width: 42, height: 42, borderRadius: 12, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  logo: { width: 30, height: 30 },
  brandTxt: { color: '#fff', fontWeight: '800', fontSize: 16, flex: 1 },
  kicker: { color: 'rgba(255,255,255,0.75)', fontSize: 13, fontWeight: '700' },
  name: { color: '#fff', fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
  phone: { color: 'rgba(255,255,255,0.85)', fontSize: 14.5, marginTop: 2 },
  body: { padding: 14, gap: 8 },
  feature: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 76, borderRadius: 18, padding: 12, borderWidth: 1.5 },
  featureFee: { backgroundColor: '#fff6df', borderColor: '#e4c56a' },
  featureFeeOn: { backgroundColor: '#f6e2a8', borderColor: '#c8962e' },
  featureAc: { backgroundColor: '#e7f6ee', borderColor: '#b7dfc8' },
  featureAcOn: { backgroundColor: C.green, borderColor: C.green },
  featureIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  featureTxt: { flex: 1, gap: 2 },
  featureTitle: { fontSize: 17, fontWeight: '800', color: C.text },
  featureHint: { fontSize: 13, lineHeight: 18, color: C.muted },
  onLight: { color: '#fff' },
  onLightSoft: { color: 'rgba(255,255,255,0.85)' },
  group: { marginTop: 10, marginBottom: 2, fontSize: 12.5, fontWeight: '800', color: C.muted, letterSpacing: 0.5, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 10, borderRadius: 14 },
  rowOn: { backgroundColor: '#e7f6ee' },
  rowTxt: { flex: 1, fontSize: 16, fontWeight: '700', color: C.text },
  rowTxtOn: { color: C.green },
  badge: { minWidth: 22, height: 22, borderRadius: 11, backgroundColor: C.gold, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeTxt: { color: C.ink, fontSize: 12, fontWeight: '800' },
  signOut: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, marginTop: 8, borderRadius: 14, backgroundColor: C.redSoft },
  signOutTxt: { color: C.red, fontWeight: '800', fontSize: 15.5 },
});
