// Sign in with the same account as the website: phone number, email or username, and password.
import { router } from 'expo-router';
import { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, C, ErrorText, Field } from '@/components/ui';
import { useSession } from '@/lib/session';

const LOGO = require('../../assets/images/musabe-logo.png');

export default function Login() {
  const { signIn } = useSession();
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true); setError('');
    try { await signIn(username.trim(), password); router.replace('/home'); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[st.wrap, { paddingTop: insets.top + 40 }]} keyboardShouldPersistTaps="handled">
        <Image source={LOGO} style={st.logo} accessibilityLabel="Musabe Schools" />
        <Text style={st.h1}>Musabe Staff</Text>
        <Text style={st.p}>Sign in with your school account, the same as on the website.</Text>
        <View style={{ gap: 14, marginTop: 10 }}>
          <Field label="Phone, email or username" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" textContentType="password" onSubmitEditing={go} returnKeyType="go" />
          <ErrorText error={error} />
          <Button label="Sign in" onPress={go} busy={busy} disabled={!username.trim() || !password} />
          <Text style={st.small}>Forgot your password or new account? Open the website once to set your own password, or ask your administrator.</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  wrap: { padding: 24, gap: 8 },
  logo: { width: 84, height: 84, alignSelf: 'center', marginBottom: 6 },
  h1: { fontSize: 26, fontWeight: '800', color: C.text, textAlign: 'center' },
  p: { color: C.muted, textAlign: 'center', lineHeight: 21 },
  small: { color: C.muted, fontSize: 13, lineHeight: 19, textAlign: 'center' },
});
