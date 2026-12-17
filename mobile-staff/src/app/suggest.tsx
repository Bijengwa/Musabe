// Toa maoni: a staff member says what should be done. The server records the person, role, school and this screen.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button, C, Card, Choice, ErrorText, Field, Screen } from '@/components/ui';
import { api } from '@/lib/api';

type Cat = 'feature' | 'change' | 'bug';
type Pri = 'low' | 'normal' | 'high';

export default function Suggest() {
  const params = useLocalSearchParams<{ from?: string }>();
  const from = Array.isArray(params.from) ? params.from[0] : params.from;
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<Cat | ''>('');
  const [priority, setPriority] = useState<Pri | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const send = async () => {
    setBusy(true); setError('');
    try {
      await api('POST', '/feedback', {
        title: title.trim(), description: description.trim(),
        category: category || undefined, priority: priority || undefined,
        app: 'staff-mobile', screen: from || 'Home',
      });
      setDone(true);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  return (
    <Screen title="Toa maoni" sub="Suggest what should be done">
      {done ? (
        <Card>
          <Text style={{ color: C.text, fontSize: 16, fontWeight: '700', lineHeight: 22 }}>Sent. Thank you. The Super Admin will read it.</Text>
          <View style={{ height: 14 }} />
          <Button label="Back" kind="plain" onPress={() => router.back()} />
        </Card>
      ) : (
        <Card style={{ gap: 14 }}>
          <Field label="Title" value={title} onChangeText={setTitle} maxLength={160} placeholder="A short title" />
          <Field label="Description" value={description} onChangeText={setDescription} multiline maxLength={4000} placeholder="What should be done, and why" />
          <View style={{ gap: 6 }}>
            <Text style={{ color: C.muted, fontWeight: '700' }}>Category (optional)</Text>
            <Choice<Cat> value={category || null} onChange={(v) => setCategory((c) => c === v ? '' : v)}
              options={[{ value: 'feature', label: 'New feature' }, { value: 'change', label: 'Change' }, { value: 'bug', label: 'Bug' }]} />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={{ color: C.muted, fontWeight: '700' }}>Priority (optional)</Text>
            <Choice<Pri> value={priority || null} onChange={(v) => setPriority((c) => c === v ? '' : v)}
              options={[{ value: 'low', label: 'Low' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'High' }]} />
          </View>
          <ErrorText error={error} />
          <Button label="Send" onPress={send} busy={busy} disabled={title.trim().length < 3 || description.trim().length < 8} />
        </Card>
      )}
    </Screen>
  );
}
