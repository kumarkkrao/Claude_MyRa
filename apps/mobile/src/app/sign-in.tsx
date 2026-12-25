import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';
import {
  AuthShell,
  Field,
  Link,
  OrLine,
  PasswordField,
  ProviderButtons,
  TestAccountChooser,
  TestBadge,
  useFinishSignIn,
} from '../components/AuthParts';
import { Button } from '../components/Button';
import { colors, s } from '../components/theme';
import { Toggle } from '../components/Toggle';
import { strings } from '../i18n';
import {
  authConfig,
  authError,
  localSocial,
  signIn,
  socialSignIn,
  type AuthConfig,
  type Provider,
  type SignInResult,
} from '../lib/auth';
import { ALLOW_DEV_TOKEN } from '../lib/env';
import { useSession } from '../lib/session';

const web = Platform.OS === 'web';

export default function SignIn() {
  const { signInWithDevToken } = useSession();
  const finish = useFinishSignIn();
  const { expired } = useLocalSearchParams<{ expired?: string }>();
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Phones stay signed in, as apps do; in a browser it is the person's choice.
  const [remember, setRemember] = useState(!web);
  const [chooser, setChooser] = useState<Provider | null>(null);
  const [devOpen, setDevOpen] = useState(false);
  const [devToken, setDevToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    authConfig()
      .then(setCfg)
      .catch(() => setError(strings.signIn.noApi));
  }, []);

  const run = async (fn: () => Promise<SignInResult | null>) => {
    setError(null);
    setBusy(true);
    try {
      await finish(await fn());
    } catch (e) {
      setError(authError(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = () => {
    if (email.includes('@') && password) void run(() => signIn({ email, password, remember }));
  };
  const social = (p: Provider) => {
    if (cfg?.mode === 'local') setChooser(p);
    else void run(() => socialSignIn(p, remember));
  };

  return (
    <AuthShell>
      {expired && <Text style={s.error}>{strings.signIn.expired}</Text>}
      <View style={[s.card, { gap: 14 }]}>
        <Text style={[s.h2, { marginTop: 0, fontSize: 20 }]}>{strings.signIn.welcome}</Text>
        {cfg?.mode === 'local' && <TestBadge />}
        <ProviderButtons
          providers={cfg?.providers ?? ['google', 'microsoft']}
          onPress={social}
          busy={busy || !cfg}
        />
        <OrLine />
        <Field
          label={strings.signIn.email}
          autoCapitalize="none"
          keyboardType="email-address"
          autoComplete="email"
          textContentType="username"
          value={email}
          onChangeText={setEmail}
        />
        <PasswordField
          label={strings.signIn.password}
          value={password}
          onChangeText={setPassword}
          onSubmitEditing={submit}
        />
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          {web ? (
            <Toggle label={strings.signIn.remember} value={remember} onChange={setRemember} />
          ) : (
            <View />
          )}
          <Link
            title={strings.signIn.forgot}
            onPress={() => router.push(`/forgot-password?email=${encodeURIComponent(email.trim())}`)}
          />
        </View>
        {web && remember && (
          <Text style={[s.muted, { fontSize: 13, marginTop: -6 }]}>{strings.signIn.rememberHint}</Text>
        )}
        {error ? (
          <Text style={s.error} accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
        <Button
          title={strings.signIn.submit}
          onPress={submit}
          disabled={busy || !cfg || !email.includes('@') || !password}
        />
        <Text style={[s.muted, { textAlign: 'center' }]}>
          {strings.signIn.noAccount}{' '}
          <Text
            accessibilityRole="link"
            style={{ color: colors.accent, fontWeight: '700' }}
            onPress={() => router.push('/sign-up')}
          >
            {strings.signIn.createAccount}
          </Text>
        </Text>
        {cfg?.mode === 'local' && <Text style={[s.muted, { fontSize: 13 }]}>{strings.signIn.localNote}</Text>}
      </View>

      {ALLOW_DEV_TOKEN && (
        <View style={[s.card, { gap: 10 }]}>
          <Link
            title={`${devOpen ? '▾' : '▸'} ${strings.signIn.devTitle}`}
            onPress={() => setDevOpen(!devOpen)}
          />
          {devOpen && (
            <>
              <TextInput
                accessibilityLabel={strings.signIn.devToken}
                placeholder={strings.signIn.devToken}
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
            </>
          )}
        </View>
      )}
      {web && (
        // In a browser the app sits under the website's address: a way back to the public pages.
        <Link
          align="center"
          title={strings.signIn.website}
          onPress={() => {
            window.location.href = '/';
          }}
        />
      )}
      <TestAccountChooser
        provider={chooser}
        onCancel={() => setChooser(null)}
        onChoose={(e, n) => {
          const p = chooser!;
          setChooser(null);
          void run(() => localSocial({ provider: p, email: e, name: n, remember }));
        }}
      />
    </AuthShell>
  );
}
