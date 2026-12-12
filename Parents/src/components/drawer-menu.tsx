// A plain navigation drawer: one icon and one label on every row, fees and academics first.
import { Image } from 'expo-image';
import { router, useGlobalSearchParams, usePathname, type Href } from 'expo-router';
import { useDrawerStatus, type DrawerContentComponentProps } from 'expo-router/drawer';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/icons';
import { ConfirmSheet, C, nice } from '@/components/ui';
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
      <View style={[st.head, { paddingTop: inset.top + 12 }]}>
        <View style={st.brand}>
          <Image source={LOGO} style={st.logo} contentFit="contain" />
          <Text style={st.brandTxt} numberOfLines={1}>{t('appName')}</Text>
        </View>
        <Text style={st.kicker}>{t('signedInAs')}</Text>
        <Text style={st.name} numberOfLines={1}>{parent?.fullName ? nice(parent.fullName) : t('helloNoName')}</Text>
        {parent?.phone ? <Text style={st.phone}>{pretty(parent.phone)}</Text> : null}
      </View>
      <View style={st.rule} />

      <ScrollView style={st.scroll} showsVerticalScrollIndicator={false} contentContainerStyle={st.list}>
        <Row icon="card" label={t('fees')} on={path === '/fees'} onPress={() => go('/fees')} />
        <Row icon="book" label={t('academics')} on={path === '/academics'} onPress={() => go('/academics')} />

        <View style={st.ruleInset} />
        <Text style={st.group}>{t('drawerEveryday')}</Text>
        <Row icon="home" label={t('tabHome')} on={path === '/home'} onPress={() => go('/home')} />
        <Row icon="bell" label={t('notices')} badge={unread} on={path === '/notices'} onPress={() => go('/notices')} />

        <View style={st.ruleInset} />
        <Text style={st.group}>{t('drawerChildPages')}</Text>
        {DRAWER_CHILD_TABS.map((tab) => (
          <Row key={tab} icon={SECTION_META[tab].icon} label={t(tab)} on={isChildTab(openTab) && openTab === tab} onPress={() => goTab(tab)} />
        ))}

        <View style={st.ruleInset} />
        <Row icon="plus" label={t('missingChild')} on={path === '/request'} onPress={() => go('/request')} />
        <Row icon="edit" label={t('suggest')} on={path === '/suggest'} onPress={() => go({ pathname: '/suggest', params: { from: path || 'menu' } })} />
        <Row icon="user" label={t('tabAccount')} on={path === '/account'} onPress={() => go('/account')} />
      </ScrollView>

      <View style={[st.foot, { paddingBottom: Math.max(inset.bottom, 8) }]}>
        <View style={st.rule} />
        <View style={st.lang} accessibilityLabel={t('language')}>
          {(['sw', 'en'] as const).map((code) => (
            <Pressable key={code} accessibilityRole="button" accessibilityState={{ selected: lang === code }} onPress={() => setLang(code as Lang)} style={[st.langItem, lang === code && st.langOn]}>
              <Text style={[st.langTxt, lang === code && st.langTxtOn]}>{code === 'sw' ? 'Kiswahili' : 'English'}</Text>
            </Pressable>
          ))}
        </View>
        <Row icon="logout" label={t('signOut')} danger on={false} onPress={() => setAsking(true)} />
      </View>

      <ConfirmSheet visible={asking} title={t('signOut')} message={t('signOutAsk')} confirmLabel={t('signOut')} cancelLabel={t('cancel')}
        onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); navigation.closeDrawer(); signOut(); }} />
    </View>
  );
}

function Row({ icon, label, on, badge = 0, danger, onPress }: { icon: IconName; label: string; on: boolean; badge?: number; danger?: boolean; onPress: () => void }) {
  const color = danger ? C.red : on ? C.green : '#3d4a43';
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} style={({ pressed }) => [st.row, on && st.rowOn, pressed && !on && st.rowPressed]}>
      <Icon name={icon} size={22} color={color} width={1.8} />
      <Text style={[st.rowTxt, { color }, on && st.rowTxtOn]} numberOfLines={1}>{label}</Text>
      {badge > 0 ? <View style={st.badge}><Text style={st.badgeTxt}>{badge > 9 ? '9+' : badge}</Text></View> : null}
    </Pressable>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#fff' },
  head: { paddingHorizontal: 20, paddingBottom: 12, gap: 1 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  logo: { width: 28, height: 28 },
  brandTxt: { flex: 1, color: C.green, fontSize: 14, fontWeight: '700' },
  kicker: { color: C.muted, fontSize: 12, fontWeight: '600' },
  name: { color: C.text, fontSize: 16, fontWeight: '700' },
  phone: { color: C.muted, fontSize: 13, marginTop: 1 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: '#e6e8e6' },
  ruleInset: { height: StyleSheet.hairlineWidth, backgroundColor: '#e6e8e6', marginHorizontal: 16, marginTop: 8, marginBottom: 4 },
  scroll: { flex: 1 },
  list: { paddingTop: 8, paddingBottom: 12 },
  group: { marginTop: 8, marginBottom: 2, paddingHorizontal: 28, fontSize: 11, fontWeight: '700', color: '#8a968f', letterSpacing: 0.6, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, height: 48, marginHorizontal: 12, paddingHorizontal: 16, borderRadius: 24 },
  rowOn: { backgroundColor: '#e7f3ec' },
  rowPressed: { backgroundColor: '#f3f5f4' },
  rowTxt: { flex: 1, fontSize: 15, fontWeight: '500' },
  rowTxtOn: { fontWeight: '700' },
  badge: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeTxt: { color: '#fff', fontSize: 11, fontWeight: '700' },
  lang: { flexDirection: 'row', marginHorizontal: 12, marginTop: 4, gap: 8 },
  langItem: { flex: 1, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  langOn: { backgroundColor: '#e7f3ec' },
  langTxt: { color: '#3d4a43', fontSize: 14, fontWeight: '600' },
  langTxtOn: { color: C.green, fontWeight: '700' },
  foot: { backgroundColor: '#fff' },
});
