// Home: who is signed in and the jobs this role can do on the phone. Only the pages the role has on the website show.
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import { Button, C, Card, Empty, Screen, nice } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

const JOBS: { page: string; href: Href; icon: IconName; title: string; text: string }[] = [
  { page: 'rollcall', href: '/rollcall', icon: 'users', title: 'Roll call', text: 'Mark each class present, absent, late, sick or with permission.' },
  { page: 'marks', href: '/marks', icon: 'edit', title: 'Exam marks', text: 'Type the marks of your papers, tick absent pupils, send them.' },
  { page: 'discipline', href: '/discipline', icon: 'shield', title: 'Discipline', text: 'Report a case and follow the open ones.' },
  { page: 'duty', href: '/duty', icon: 'clipboard', title: 'Duty report', text: 'Write the day report of the Teacher on Duty.' },
  { page: 'stock', href: '/stock', icon: 'box', title: 'Stock levels', text: 'What each library or store has, low and out of stock.' },
];

export default function Home() {
  const { me, can, refresh, signOut } = useSession();
  const [unread, setUnread] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(() => { api<{ unread: number }>('GET', '/notifications').then((n) => setUnread(n.unread)).catch(() => {}); }, []);
  useFocusEffect(load);
  const pull = async () => { setRefreshing(true); await refresh().catch(() => {}); load(); setRefreshing(false); };
  if (!me) return null;
  const jobs = JOBS.filter((j) => can(j.page));
  return (
    <Screen back={false} title={`Hello, ${nice(me.user.fullName.split(' ')[0])}`} sub={`${me.user.roleLabel}${me.user.school ? ` · ${me.user.school.shortName}` : ''}`} refreshing={refreshing} onRefresh={pull}>
      <Card onPress={() => router.push('/notifications')} label={`Notifications, ${unread} new`}>
        <View style={st.row}>
          <View style={st.icon}><Icon name="bell" size={22} color={C.teal} /></View>
          <View style={{ flex: 1 }}><Text style={st.title}>Notifications</Text><Text style={st.text}>{unread ? `${unread} new` : 'Nothing new'}</Text></View>
          <Icon name="chev" size={20} color={C.muted} />
        </View>
      </Card>
      <Card onPress={() => router.push({ pathname: '/suggest', params: { from: 'Home' } })} label="Toa maoni">
        <View style={st.row}>
          <View style={st.icon}><Icon name="edit" size={22} color={C.teal} /></View>
          <View style={{ flex: 1 }}><Text style={st.title}>Toa maoni</Text><Text style={st.text}>Suggest what should be done in the app.</Text></View>
          <Icon name="chev" size={20} color={C.muted} />
        </View>
      </Card>
      {jobs.map((j) => (
        <Card key={j.page} onPress={() => router.push(j.href)} label={j.title}>
          <View style={st.row}>
            <View style={st.icon}><Icon name={j.icon} size={22} color={C.teal} /></View>
            <View style={{ flex: 1 }}><Text style={st.title}>{j.title}</Text><Text style={st.text}>{j.text}</Text></View>
            <Icon name="chev" size={20} color={C.muted} />
          </View>
        </Card>
      ))}
      {!jobs.length && <Card><Empty icon="info">Your role has no phone jobs yet. Use the website for your work; notifications show here.</Empty></Card>}
      <Text style={st.note}>Everything else is on the website, with the same account.</Text>
      <Button kind="plain" icon="logout" label="Sign out" onPress={signOut} />
    </Screen>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  icon: { width: 46, height: 46, borderRadius: 14, backgroundColor: C.tealSoft, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '800', color: C.text },
  text: { color: C.muted, marginTop: 2, lineHeight: 19 },
  note: { color: C.muted, textAlign: 'center', fontSize: 13, marginTop: 6 },
});
