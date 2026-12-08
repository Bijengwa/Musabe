// Shared building blocks: paper background, compact header, cards, empty and loading states.
// The old floating bottom bar and the long pill strip are gone. A drawer (see drawer-menu) is the menu.
import { LinearGradient } from 'expo-linear-gradient';
import { router, useNavigation } from 'expo-router';
import { type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut, SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSession } from '@/lib/session';
import { Icon, type IconName } from './icons';

export const C = {
  green: '#0f5a3a', green2: '#1b7a4c', gold: '#e0b03a', goldSoft: '#fbf3dc',
  bg: '#f3f0e7', card: '#ffffff', text: '#16241c', muted: '#5c6d63', line: '#e4ddd0',
  red: '#b42318', redSoft: '#fdecea', amber: '#8a5a00', amberSoft: '#fff4d6', okSoft: '#e5f5ec',
  ink: '#3d2c06',
};
// The colour of each school (same as the ID cards): English Medium green, Boys blue, Girls pink.
export const SCHOOL_COLOR: Record<string, string> = { pre: '#2e8b57', boys: '#2563eb', girls: '#db2777' };
export const schoolColor = (code?: string) => SCHOOL_COLOR[code || ''] || C.green;

// "ABBA THEONAS WAMBURA" -> "Abba Theonas Wambura" (the school writes names in capitals; they are easier to read this way)
export const nice = (v = '') => v.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());

// Side space of every page. Comfortable on a narrow Android screen, not cramped and not wasteful.
export const PAD = 16;

function openDrawerFrom(navigation: unknown) {
  const nav = navigation as { openDrawer?: () => void; dispatch?: (action: { type: string }) => void };
  if (typeof nav.openDrawer === 'function') nav.openDrawer();
  else nav.dispatch?.({ type: 'OPEN_DRAWER' });
}

function MenuButton({ badge }: { badge: number }) {
  const { t } = useSession();
  const navigation = useNavigation();
  return (
    <Pressable hitSlop={6} style={s.iconBtn} accessibilityRole="button" accessibilityLabel={t('openMenu')} onPress={() => openDrawerFrom(navigation)}>
      <Icon name="menu" size={22} color={C.green} width={2.2} />
      {badge > 0 && <View style={s.badge}><Text style={s.badgeTxt}>{badge > 9 ? '9+' : badge}</Text></View>}
    </Pressable>
  );
}

function BackButton({ onPress, label }: { onPress: () => void; label: string }) {
  return (
    <Pressable hitSlop={6} style={s.iconBtn} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      <Icon name="back" size={22} color={C.green} width={2.2} />
    </Pressable>
  );
}

export function Screen({ title, back = true, onBack, backLabel, menu = false, right, badge = 0, children }: {
  title?: string; back?: boolean; onBack?: () => void; backLabel?: string; menu?: boolean; right?: ReactNode; badge?: number; children: ReactNode;
}) {
  const { t } = useSession();
  const inset = useSafeAreaInsets();
  const goBack = onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/home')));
  return (
    <View style={s.screen}>
      <LinearGradient colors={['#f7f4ec', '#f3f6f1', '#e7f2ea']} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={[s.orb, { top: -80, right: -120, backgroundColor: '#cfe8d8' }]} />
      <View pointerEvents="none" style={[s.orb, { bottom: -100, left: -130, backgroundColor: '#f3e2ae', opacity: 0.45 }]} />

      <View style={s.column}>
        {title !== undefined && (
          <View style={[s.header, { paddingTop: inset.top + 8 }]}>
            <View style={s.bar}>
              {back ? <BackButton onPress={goBack} label={backLabel || t('back')} /> : menu ? <MenuButton badge={badge} /> : <View style={s.slot} />}
              <Text style={s.title} numberOfLines={1} accessibilityRole="header">{title}</Text>
              <View style={s.slot}>{back && menu ? <MenuButton badge={badge} /> : right}</View>
            </View>
          </View>
        )}
        <KeyboardAvoidingView style={[s.body, title === undefined && { paddingTop: inset.top }]} behavior="padding">{children}</KeyboardAvoidingView>
        <View style={{ height: inset.bottom }} />
      </View>
    </View>
  );
}

// A white rounded card. `accent` paints the school colour on the left edge.
export const Card = ({ children, style, onPress, accent }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; accent?: string }) => {
  const body = <View style={[s.card, accent ? { borderLeftWidth: 4, borderLeftColor: accent } : null, style]}>{children}</View>;
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => pressed && { opacity: 0.92, transform: [{ scale: 0.99 }] }}>
      {body}
    </Pressable>
  );
};

// Bottom sheet for yes/no questions (sign out, ...): a dimmed page, a rounded sheet sliding up, one clear action.
export function ConfirmSheet({ visible, icon = 'logout', title, message, confirmLabel, cancelLabel, onConfirm, onCancel }: {
  visible: boolean; icon?: IconName; title: string; message: string; confirmLabel: string; cancelLabel: string; onConfirm: () => void; onCancel: () => void;
}) {
  const inset = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onCancel} statusBarTranslucent navigationBarTranslucent>
      <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(150)} style={s.scrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onCancel} accessibilityLabel={cancelLabel} />
        <Animated.View entering={SlideInDown.springify().damping(20).stiffness(220)} style={[s.sheet, { paddingBottom: Math.max(inset.bottom, 16) + 8 }]}>
          <View style={s.grab} />
          <View style={s.sheetIcon}><Icon name={icon} size={28} color={C.red} width={2} /></View>
          <Text style={s.sheetTitle}>{title}</Text>
          <Text style={s.sheetMsg}>{message}</Text>
          <View style={s.sheetBtns}>
            <Button kind="destructive" icon={icon} label={confirmLabel} onPress={onConfirm} />
            <Button kind="plain" label={cancelLabel} onPress={onCancel} />
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

export function Button({ label, onPress, busy, kind = 'primary', disabled, icon }: { label: string; onPress: () => void; busy?: boolean; kind?: 'primary' | 'plain' | 'danger' | 'destructive'; disabled?: boolean; icon?: IconName }) {
  const st = kind === 'primary' ? s.btnP : kind === 'danger' ? s.btnD : kind === 'destructive' ? s.btnX : s.btnPlain;
  const fg = kind === 'plain' ? C.green : kind === 'danger' ? C.red : '#fff';
  return (
    <Pressable onPress={onPress} disabled={busy || disabled} accessibilityRole="button"
      style={({ pressed }) => [s.btn, st, (busy || disabled) && { opacity: 0.5 }, pressed && { transform: [{ scale: 0.98 }], opacity: 0.92 }]}>
      {busy ? <ActivityIndicator color={fg} /> : <>
        {icon ? <Icon name={icon} size={19} color={fg} width={2.2} /> : null}
        <Text style={[s.btnTxt, { color: fg }]}>{label}</Text>
      </>}
    </Pressable>
  );
}

export const Pill = ({ label, tone = 'muted', icon }: { label: string; tone?: 'muted' | 'ok' | 'warn' | 'bad' | 'gold'; icon?: IconName }) => {
  const bg = { muted: '#e7eeea', ok: C.okSoft, warn: C.amberSoft, bad: C.redSoft, gold: C.goldSoft }[tone];
  const fg = { muted: C.muted, ok: C.green, warn: C.amber, bad: C.red, gold: C.amber }[tone];
  return (
    <View style={[s.pill, { backgroundColor: bg }]}>
      {icon ? <Icon name={icon} size={13} color={fg} width={2.4} /> : null}
      <Text style={[s.pillTxt, { color: fg }]}>{label}</Text>
    </View>
  );
};

export const Lead = ({ children }: { children: ReactNode }) => <Text style={s.lead}>{children}</Text>;

// Empty list: a soft icon, a sentence, and an optional hint, instead of one grey line.
export const Empty = ({ children, icon = 'inbox', hint }: { children: ReactNode; icon?: IconName; hint?: string }) => (
  <View style={s.empty}>
    <View style={s.emptyIcon}><Icon name={icon} size={26} color={C.green2} /></View>
    <Text style={s.emptyTxt}>{children}</Text>
    {hint ? <Text style={s.emptyHint}>{hint}</Text> : null}
  </View>
);
export const ErrorText = ({ error }: { error?: string }) => (error ? (
  <View style={s.err} accessibilityRole="alert"><Icon name="alert" size={18} color={C.red} /><Text style={s.errTxt}>{error}</Text></View>
) : null);
export const Loading = () => { const { t } = useSession(); return <View style={s.center}><ActivityIndicator color={C.green} size="large" /><Text style={s.muted}>{t('loading')}</Text></View>; };
export const Row = ({ label, value }: { label: string; value: ReactNode }) => (
  <View style={s.row}><Text style={s.rowL}>{label}</Text>{typeof value === 'string' ? <Text style={s.rowV}>{value}</Text> : value}</View>
);
export const Section = ({ children }: { children: ReactNode }) => <Text style={s.h2}>{children}</Text>;

// Filter chips (notices, a few choices). Not used as the main way around the app.
export function Tabs<T extends string>({ options, value, onChange }: { options: { value: T; label: string; icon?: IconName; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs} style={s.tabsScroll}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} style={[s.tab, on && s.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
            {o.icon ? <Icon name={o.icon} size={17} color={on ? '#fff' : C.muted} width={2} /> : null}
            <Text style={[s.tabTxt, on && s.tabTxtOn]}>{o.label}</Text>
            {o.count ? <View style={[s.tabCount, on && { backgroundColor: 'rgba(255,255,255,0.28)' }]}><Text style={[s.tabCountTxt, on && { color: '#fff' }]}>{o.count}</Text></View> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// Two or three equal choices (language, relation, term).
export function Choice<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={s.choice}>
      {options.map((o) => (
        <Pressable key={o.value} onPress={() => onChange(o.value)} style={[s.choiceItem, value === o.value && s.choiceOn]} accessibilityRole="button" accessibilityState={{ selected: value === o.value }}>
          <Text style={[s.choiceTxt, value === o.value && s.choiceTxtOn]} numberOfLines={1}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  column: { flex: 1, width: '100%', maxWidth: 560, alignSelf: 'center' },
  orb: { position: 'absolute', width: 280, height: 280, borderRadius: 140, opacity: 0.55 },
  body: { flex: 1 },

  header: { paddingHorizontal: 16, paddingBottom: 10, backgroundColor: 'rgba(255,255,255,0.94)', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, zIndex: 2 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  slot: { width: 44, alignItems: 'flex-end', justifyContent: 'center' },
  iconBtn: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', borderWidth: 1, borderColor: C.line },
  title: { flex: 1, color: C.text, fontSize: 20, fontWeight: '800', letterSpacing: -0.3 },
  badge: { position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.gold, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, borderWidth: 1.5, borderColor: '#fff' },
  badgeTxt: { color: C.ink, fontSize: 10, fontWeight: '900' },

  card: { backgroundColor: C.card, borderRadius: 18, padding: 16, borderWidth: 1, borderColor: 'rgba(22,36,28,0.06)',
    shadowColor: '#14281c', shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  scrim: { flex: 1, backgroundColor: 'rgba(8,24,16,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 12, alignItems: 'center', gap: 10 },
  grab: { width: 44, height: 5, borderRadius: 3, backgroundColor: C.line, marginBottom: 10 },
  sheetIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: C.redSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  sheetTitle: { fontSize: 22, fontWeight: '800', color: C.text, letterSpacing: -0.3 },
  sheetMsg: { fontSize: 16, color: C.muted, textAlign: 'center', lineHeight: 23, paddingHorizontal: 6, marginBottom: 8 },
  sheetBtns: { alignSelf: 'stretch', gap: 10 },
  btnX: { backgroundColor: C.red },

  btn: { flexDirection: 'row', gap: 8, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', minHeight: 52 },
  btnP: { backgroundColor: C.green },
  btnD: { backgroundColor: C.redSoft, borderWidth: 1, borderColor: '#f3c5bf' },
  btnPlain: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: C.line },
  btnTxt: { fontWeight: '800', fontSize: 16 },

  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 6, alignSelf: 'flex-start' },
  pillTxt: { fontSize: 13, fontWeight: '700' },

  lead: { color: C.muted, fontSize: 15.5, lineHeight: 22 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 22, paddingHorizontal: 8 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: C.okSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  emptyTxt: { color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'center', lineHeight: 22 },
  emptyHint: { color: C.muted, textAlign: 'center', lineHeight: 20, fontSize: 14.5 },
  err: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: C.redSoft, padding: 12, borderRadius: 14 },
  errTxt: { flex: 1, color: C.red, lineHeight: 20, fontWeight: '600' },
  center: { flex: 1, minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  muted: { color: C.muted, fontSize: 15 },
  h2: { fontSize: 13, fontWeight: '800', color: C.muted, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 4 },

  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, gap: 12 },
  rowL: { color: C.muted, flexShrink: 0, fontSize: 15.5 },
  rowV: { color: C.text, fontWeight: '700', flexShrink: 1, textAlign: 'right', fontSize: 15.5 },

  tabsScroll: { flexGrow: 0 },
  tabs: { paddingHorizontal: PAD, gap: 8, paddingVertical: 2 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line },
  tabOn: { backgroundColor: C.green, borderColor: C.green },
  tabTxt: { color: C.muted, fontWeight: '700', fontSize: 14.5 },
  tabTxtOn: { color: '#fff' },
  tabCount: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: C.redSoft, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  tabCountTxt: { color: C.red, fontSize: 11.5, fontWeight: '800' },

  input: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: C.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, minHeight: 52, fontSize: 17, color: C.text },
  label: { color: C.text, fontWeight: '700', marginBottom: 6, fontSize: 15 },
  choice: { flexDirection: 'row', backgroundColor: '#e7efe9', borderRadius: 14, padding: 4, gap: 4 },
  choiceItem: { flex: 1, minHeight: 44, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  choiceOn: { backgroundColor: '#fff' },
  choiceTxt: { color: C.muted, fontWeight: '700', fontSize: 14.5 },
  choiceTxtOn: { color: C.green, fontWeight: '800' },
});
