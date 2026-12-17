// Toa maoni: a parent says what should be done in this app.
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/icons';
import { PAD, Button, C, Card, Choice, ErrorText, Lead, Screen, s } from '@/components/ui';
import { api, type Me, type School } from '@/lib/api';
import { useSession } from '@/lib/session';

type Cat = 'feature' | 'change' | 'bug';
type Pri = 'low' | 'normal' | 'high';

export default function SuggestScreen() {
  const { t } = useSession();
  const params = useLocalSearchParams<{ from?: string }>();
  const from = Array.isArray(params.from) ? params.from[0] : params.from;
  const [schools, setSchools] = useState<School[]>([]);
  const [school, setSchool] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<Cat | ''>('');
  const [priority, setPriority] = useState<Pri | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    api<Me>('GET', '/me', undefined, t('netError')).then((d) => {
      const seen = new Set<number>();
      const list: School[] = [];
      for (const c of d.children) {
        if (!seen.has(c.school.id)) { seen.add(c.school.id); list.push(c.school); }
      }
      setSchools(list);
    }).catch(() => {});
  }, [t]);

  const send = async () => {
    setBusy(true); setError('');
    try {
      await api('POST', '/feedback', {
        title: title.trim(), description: description.trim(),
        category: category || undefined, priority: priority || undefined,
        screen: from || 'menu', schoolId: school ? Number(school) : undefined,
      }, t('netError'));
      setDone(true);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  return (
    <Screen title={t('suggest')} menu>
      <ScrollView contentContainerStyle={st.wrap} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Lead>{t('suggestIntro')}</Lead>
        {done ? (
          <Card>
            <View style={st.okRow}><Icon name="check" size={18} color={C.green} width={2.6} /><Text style={st.ok}>{t('suggestSent')}</Text></View>
          </Card>
        ) : (
          <Card style={{ gap: 12 }}>
            <View><Text style={s.label}>{t('suggestTitle')}</Text><TextInput style={s.input} value={title} onChangeText={setTitle} maxLength={160} placeholder={t('suggestTitlePh')} accessibilityLabel={t('suggestTitle')} /></View>
            <View><Text style={s.label}>{t('suggestBody')}</Text><TextInput style={[s.input, { minHeight: 110, textAlignVertical: 'top' }]} value={description} onChangeText={setDescription} multiline maxLength={4000} placeholder={t('suggestBodyPh')} accessibilityLabel={t('suggestBody')} /></View>
            <View>
              <Text style={s.label}>{t('suggestCategory')}</Text>
              <Choice<Cat | ''> value={category} onChange={(v) => setCategory((c) => (c === v ? '' : v) as Cat | '')}
                options={[{ value: 'feature', label: t('suggestFeature') }, { value: 'change', label: t('suggestChange') }, { value: 'bug', label: t('suggestBug') }]} />
            </View>
            <View>
              <Text style={s.label}>{t('suggestPriority')}</Text>
              <Choice<Pri | ''> value={priority} onChange={(v) => setPriority((c) => (c === v ? '' : v) as Pri | '')}
                options={[{ value: 'low', label: t('suggestLow') }, { value: 'normal', label: t('suggestNormal') }, { value: 'high', label: t('suggestHigh') }]} />
            </View>
            {schools.length === 1 ? <Text style={s.muted}>{t('suggestOneSchool', { name: schools[0].shortName })}</Text> : null}
            {schools.length > 1 ? (
              <View>
                <Text style={s.label}>{t('suggestSchool')}</Text>
                <View style={{ gap: 8 }}>
                  {schools.map((x) => {
                    const on = school === String(x.id);
                    return (
                      <Pressable key={x.id} onPress={() => setSchool(on ? '' : String(x.id))} accessibilityRole="radio" accessibilityState={{ selected: on }}
                        style={[st.school, on && { borderColor: C.green, backgroundColor: '#e7f3ec' }]}>
                        <View style={[st.radio, { borderColor: on ? C.green : C.line }]}>{on ? <View style={[st.radioDot, { backgroundColor: C.green }]} /> : null}</View>
                        <Text style={st.schoolTxt}>{x.shortName}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}
            <ErrorText error={error} />
            <Button label={t('suggestSend')} onPress={send} busy={busy} disabled={title.trim().length < 3 || description.trim().length < 8} />
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: PAD, paddingTop: 16, gap: 14, paddingBottom: 36 },
  ok: { flex: 1, color: C.green, fontWeight: '700' },
  okRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  school: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1.5, borderColor: C.line, backgroundColor: '#fff' },
  schoolTxt: { flex: 1, color: C.text, fontWeight: '700', fontSize: 15 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 11, height: 11, borderRadius: 6 },
});
