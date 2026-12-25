import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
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
  signUp,
  socialSignIn,
  type AuthConfig,
  type Provider,
  type SignInResult,
} from '../lib/auth';

const web = Platform.OS === 'web';

export default function SignUp() {
  const finish = useFinishSignIn();
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [remember, setRemember] = useState(true);
  const [chooser, setChooser] = useState<Provider | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkEmail, setCheckEmail] = useState(false);

  useEffect(() => {
    authConfig()
      .then(setCfg)
      .catch(() => setError(strings.signIn.noApi));
  }, []);

  const min = cfg?.password_min_length ?? 8;
  const mismatch = confirm.length > 0 && confirm !== password;
  const ready =
    !!cfg && name.trim().length > 0 && email.includes('@') && password.length >= min && confirm === password;

  const run = async (fn: () => Promise<SignInResult | null>) => {
    setError(null);
    setBusy(true);
    try {
      const r = await fn();
      if (r?.kind === 'check_email') setCheckEmail(true);
      else await finish(r);
    } catch (e) {
      setError(authError(e));
    } finally {
      setBusy(false);
    }
  };

  if (checkEmail)
    return (
      <AuthShell>
        <View style={[s.card, { gap: 12 }]}>
          <Text style={s.text}>{strings.signUp.checkEmail(email.trim())}</Text>
          <Button title={strings.signUp.signIn} onPress={() => router.replace('/sign-in')} />
        </View>
      </AuthShell>
    );

  return (
    <AuthShell subtitle={strings.signUp.intro}>
      <View style={[s.card, { gap: 14 }]}>
        <Text style={[s.h2, { marginTop: 0, fontSize: 20 }]} accessibilityRole="header">
          {strings.signUp.title}
        </Text>
        {cfg?.mode === 'local' && <TestBadge />}
        <ProviderButtons
          providers={cfg?.providers ?? ['google', 'microsoft']}
          busy={busy || !cfg}
          onPress={(p) => (cfg?.mode === 'local' ? setChooser(p) : void run(() => socialSignIn(p, remember)))}
        />
        <OrLine />
        <Field
          label={strings.signUp.name}
          hint={strings.signUp.nameHint}
          autoComplete="name"
          textContentType="name"
          value={name}
          onChangeText={setName}
        />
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
          label={strings.signUp.password}
          hint={strings.signUp.passwordHint(min)}
          value={password}
          onChangeText={setPassword}
          newPassword
        />
        <PasswordField label={strings.signUp.confirm} value={confirm} onChangeText={setConfirm} newPassword />
        {mismatch && <Text style={s.error}>{strings.signUp.mismatch}</Text>}
        {web && <Toggle label={strings.signIn.remember} value={remember} onChange={setRemember} />}
        {error ? (
          <Text style={s.error} accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
        <Button
          title={strings.signUp.submit}
          disabled={busy || !ready}
          onPress={() => void run(() => signUp({ email, password, name, remember }))}
        />
        <Text style={[s.muted, { fontSize: 13 }]}>{strings.signUp.terms}</Text>
        <Text style={[s.muted, { textAlign: 'center' }]}>
          {strings.signUp.haveAccount}{' '}
          <Text
            accessibilityRole="link"
            style={{ color: colors.accent, fontWeight: '700' }}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/sign-in'))}
          >
            {strings.signUp.signIn}
          </Text>
        </Text>
      </View>
      {web && (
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
