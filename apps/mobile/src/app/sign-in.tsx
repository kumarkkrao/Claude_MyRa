import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { colors, s } from '../components/theme';
import { Icon } from '../components/ui';
import { strings } from '../i18n';
import { ALLOW_DEV_TOKEN } from '../lib/env';
import { supabase, useSession } from '../lib/session';

export default function SignIn() {
  const { signInWithDevToken } = useSession();
  const { expired } = useLocalSearchParams<{ expired?: string }>();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [devToken, setDevToken] = useState('');
  const [error, setError] = useState<string | null>(null);

  const sendCode = async () => {
    setError(null);
    const { error: e } = await supabase!.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true },
    });
    if (e) setError(e.message);
    else setSent(true);
  };
  const verify = async () => {
    setError(null);
    const { error: e } = await supabase!.auth.verifyOtp({
      email: email.trim(),
      token: code.trim(),
      type: 'email',
    });
    if (e) setError(e.message);
    else router.replace('/home');
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={[s.screen, { maxWidth: 480, justifyContent: 'center' }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: 22,
              backgroundColor: colors.accent,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="shield-checkmark" size={38} color="#fff" />
          </View>
          <Text style={[s.h1, { fontSize: 32 }]} accessibilityRole="header">
            {strings.appName}
          </Text>
          <Text style={[s.muted, { textAlign: 'center' }]}>{strings.tagline}</Text>
        </View>
        {expired && <Text style={s.error}>{strings.signIn.expired}</Text>}
        {supabase ? (
          <View style={[s.card, { gap: 12 }]}>
            <Text style={[s.h2, { marginTop: 0 }]}>{strings.signIn.title}</Text>
            <TextInput
              accessibilityLabel={strings.signIn.email}
              placeholder={strings.signIn.email}
              style={s.input}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              value={email}
              onChangeText={setEmail}
            />
            {!sent ? (
              <Button title={strings.signIn.sendCode} onPress={sendCode} disabled={!email.includes('@')} />
            ) : (
              <>
                <TextInput
                  accessibilityLabel={strings.signIn.code}
                  placeholder={strings.signIn.code}
                  style={s.input}
                  keyboardType="number-pad"
                  autoComplete="one-time-code"
                  value={code}
                  onChangeText={setCode}
                />
                <Button title={strings.signIn.verify} onPress={verify} disabled={code.trim().length < 6} />
              </>
            )}
            <Text style={s.muted}>{strings.signIn.socialSoon}</Text>
          </View>
        ) : (
          <Text style={s.muted}>{strings.signIn.notConfigured}</Text>
        )}
        {ALLOW_DEV_TOKEN && (
          <View style={[s.card, { gap: 12 }]}>
            <Text style={[s.h2, { marginTop: 0 }]}>{strings.signIn.devToken}</Text>
            <TextInput
              accessibilityLabel={strings.signIn.devToken}
              style={[s.input, { minHeight: 80 }]}
              multiline
              autoCapitalize="none"
              value={devToken}
              onChangeText={setDevToken}
            />
            <Button
              kind="secondary"
              title={strings.signIn.useDevToken}
              disabled={devToken.length < 20}
              onPress={async () => {
                await signInWithDevToken(devToken);
                router.replace('/home');
              }}
            />
          </View>
        )}
        {error ? <Text style={s.error}>{error}</Text> : null}
        {Platform.OS === 'web' && (
          // In a browser the app sits under the website's address: a way back to the public pages.
          <Text
            accessibilityRole="link"
            style={{ color: colors.accent, textAlign: 'center', marginTop: 8 }}
            onPress={() => {
              window.location.href = '/';
            }}
          >
            {strings.signIn.website}
          </Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
