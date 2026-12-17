// Building blocks of every staff screen: header with back, cards, buttons, pills, fields, empty and error states.
// Colours follow the staff splash (deep green and teal), with text contrast at WCAG AA.
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from './icons';

export const C = {
  deep: '#0a2f23', green: '#0d4a3d', teal: '#12806f', tealSoft: '#e0f3ee',
  bg: '#f1f6f4', card: '#ffffff', text: '#11231d', muted: '#566b63', line: '#dbe6e1',
  red: '#b42318', redSoft: '#fdecea', amber: '#8a5a00', amberSoft: '#fff4d6', okSoft: '#e1f3e8', ok: '#17663f',
  blue: '#1d4ed8', blueSoft: '#e6edfd',
};
export const PAD = 18;

// "ABBA THEONAS WAMBURA" -> "Abba Theonas Wambura"
export const nice = (v = '') => v.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });
export const fmtDay = (d?: string | null) => (d ? new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const fmtTime = (d?: string | null) => (d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

export function Screen({ title, sub, back = true, right, children, scroll = true, refreshing, onRefresh }: {
  title: string; sub?: string; back?: boolean; right?: ReactNode; children: ReactNode; scroll?: boolean; refreshing?: boolean; onRefresh?: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={s.root}>
      <LinearGradient colors={[C.deep, C.green, C.teal]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.head, { paddingTop: insets.top + 12 }]}>
        <View style={s.headRow}>
          {back ? (
            <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/home'))} style={s.back} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10}>
              <Icon name="back" size={22} color="#fff" />
            </Pressable>
          ) : null}
          <View style={{ flex: 1 }}>
            <Text style={s.title} numberOfLines={1}>{title}</Text>
            {sub ? <Text style={s.sub} numberOfLines={1}>{sub}</Text> : null}
          </View>
          {right}
        </View>
      </LinearGradient>
      {scroll ? (
        <ScrollView contentContainerStyle={[s.body, { paddingBottom: insets.bottom + 40 }]} keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} colors={[C.teal]} /> : undefined}>
          {children}
        </ScrollView>
      ) : <View style={{ flex: 1 }}>{children}</View>}
    </View>
  );
}

export const Card = ({ children, style, onPress, label }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; label?: string }) =>
  onPress ? <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [s.card, style, pressed && { opacity: 0.85 }]}>{children}</Pressable>
    : <View style={[s.card, style]}>{children}</View>;

export function Button({ label, onPress, busy, kind = 'primary', disabled, icon }: { label: string; onPress: () => void; busy?: boolean; kind?: 'primary' | 'plain' | 'danger'; disabled?: boolean; icon?: IconName }) {
  const off = disabled || busy;
  const fg = kind === 'primary' ? '#fff' : kind === 'danger' ? C.red : C.green;
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!busy }}
      style={({ pressed }) => [s.btn, kind === 'primary' ? { backgroundColor: C.teal } : kind === 'danger' ? { backgroundColor: C.redSoft } : { backgroundColor: C.tealSoft }, (off || pressed) && { opacity: off ? 0.5 : 0.85 }]}>
      {busy ? <ActivityIndicator color={fg} /> : <>{icon ? <Icon name={icon} size={18} color={fg} /> : null}<Text style={[s.btnTxt, { color: fg }]}>{label}</Text></>}
    </Pressable>
  );
}

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'muted';
const TONE: Record<Tone, [string, string]> = { ok: [C.ok, C.okSoft], warn: [C.amber, C.amberSoft], bad: [C.red, C.redSoft], info: [C.blue, C.blueSoft], muted: [C.muted, '#eef2f0'] };
export const Pill = ({ label, tone = 'muted' }: { label: string; tone?: Tone }) => (
  <View style={[s.pill, { backgroundColor: TONE[tone][1] }]}><Text style={[s.pillTxt, { color: TONE[tone][0] }]}>{label}</Text></View>
);

export const Field = ({ label, ...p }: TextInputProps & { label: string }) => (
  <View style={{ gap: 6 }}>
    <Text style={s.label}>{label}</Text>
    <TextInput placeholderTextColor="#8a9a93" accessibilityLabel={label} {...p} style={[s.input, p.multiline && { minHeight: 90, textAlignVertical: 'top' }, p.style]} />
  </View>
);

export function Choice<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T | null; onChange: (v: T) => void }) {
  return (
    <View style={s.choice}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="radio" accessibilityLabel={o.label} accessibilityState={{ selected: on }} style={[s.chip, on && s.chipOn]}>
            <Text style={[s.chipTxt, on && { color: '#fff' }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const Empty = ({ children, icon = 'inbox' }: { children: ReactNode; icon?: IconName }) => (
  <View style={s.empty}><Icon name={icon} size={30} color={C.muted} /><Text style={s.emptyTxt}>{children}</Text></View>
);
export const ErrorText = ({ error }: { error?: string }) => (error ? <View style={s.err} accessibilityRole="alert"><Icon name="alert" size={18} color={C.red} /><Text style={s.errTxt}>{error}</Text></View> : null);
export const Loading = () => <View style={s.loading}><ActivityIndicator color={C.teal} size="large" /><Text style={s.muted}>Loading…</Text></View>;
export const Section = ({ children }: { children: ReactNode }) => <Text style={s.h2}>{children}</Text>;
export const Row = ({ label, value }: { label: string; value: ReactNode }) => (
  <View style={s.row}><Text style={s.muted}>{label}</Text>{typeof value === 'string' ? <Text style={s.rowV}>{value}</Text> : value}</View>
);

export const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  head: { paddingHorizontal: PAD, paddingBottom: 18, borderBottomLeftRadius: 22, borderBottomRightRadius: 22 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  back: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: 21, fontWeight: '800', letterSpacing: -0.3 },
  sub: { color: 'rgba(255,255,255,0.85)', fontSize: 13.5, marginTop: 2 },
  body: { padding: PAD, gap: 12 },
  card: { backgroundColor: C.card, borderRadius: 18, padding: 16, borderWidth: 1, borderColor: C.line },
  btn: { minHeight: 50, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 18 },
  btnTxt: { fontWeight: '800', fontSize: 15.5 },
  pill: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' },
  pillTxt: { fontWeight: '700', fontSize: 12.5 },
  label: { color: C.text, fontWeight: '700', fontSize: 14 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: C.text },
  choice: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderRadius: 99, borderWidth: 1, borderColor: C.line, backgroundColor: '#fff', paddingHorizontal: 14, paddingVertical: 9 },
  chipOn: { backgroundColor: C.teal, borderColor: C.teal },
  chipTxt: { color: C.text, fontWeight: '700' },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 26 },
  emptyTxt: { color: C.muted, textAlign: 'center', lineHeight: 20 },
  err: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: C.redSoft, borderRadius: 12, padding: 12 },
  errTxt: { flex: 1, color: C.red, fontWeight: '600', lineHeight: 20 },
  loading: { alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 60 },
  muted: { color: C.muted },
  h2: { color: C.muted, fontWeight: '800', fontSize: 12.5, letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, gap: 10 },
  rowV: { color: C.text, fontWeight: '700', flexShrink: 1, textAlign: 'right' },
});
