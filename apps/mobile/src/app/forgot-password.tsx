import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { AuthShell, Field, Link, TestBadge } from '../components/AuthParts';
import { Button } from '../components/Button';
import { colors, s } from '../components/theme';
import { strings } from '../i18n';
import { authConfig, authError, forgotPassword, latestLocalEmail, type AuthConfig } from '../lib/auth';

export default function ForgotPassword() {
  const params = useLocalSearchParams<{ email?: string }>();
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [email, setEmail] = useState(params.email ?? '');
  const [sent, setSent] = useState(false);
  const [local, setLocal] = useState<{ link: string | null } | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    authConfig()
      .then(setCfg)
      .catch(() => setError(strings.signIn.noApi));
  }, []);

  const send = async () => {
    setError(null);
    setBusy(true);
    try {
      await forgotPassword(email);
      setSent(true);
      // On a test PC no email goes out: show what it would have said, so the flow can be tried.
      if (cfg?.mode === 'local') setLocal(await latestLocalEmail(email));
    } catch (e) {
      setError(authError(e));
    } finally {
      setBusy(false);
    }
  };

  const openLink = (link: string) => {
    const u = new URL(link);
    if (Platform.OS === 'web' && typeof window !== 'undefined' && u.origin === window.location.origin)
      window.location.href = link;
    else router.push(`/reset-password?token=${u.searchParams.get('token') ?? ''}`);
  };

  return (
    <AuthShell>
      <View style={[s.card, { gap: 14 }]}>
        <Text style={[s.h2, { marginTop: 0, fontSize: 20 }]} accessibilityRole="header">
          {strings.forgot.title}
        </Text>
        {!sent ? (
          <>
            <Text style={s.muted}>{strings.forgot.intro}</Text>
            <Field
              label={strings.signIn.email}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              value={email}
              onChangeText={setEmail}
              onSubmitEditing={() => email.includes('@') && void send()}
            />
            {error ? <Text style={s.error}>{error}</Text> : null}
            <Button
              title={strings.forgot.submit}
              onPress={send}
              disabled={busy || !cfg || !email.includes('@')}
            />
          </>
        ) : (
          <Text style={s.text} accessibilityLiveRegion="polite">
            {strings.forgot.sent(email.trim())}
          </Text>
        )}
        {sent && cfg?.mode === 'local' && local !== undefined && (
          <View style={{ gap: 8, padding: 12, borderRadius: 12, backgroundColor: colors.warnSoft }}>
            <TestBadge />
            <Text style={[s.text, { fontWeight: '600' }]}>{strings.forgot.localEmail}</Text>
            {local?.link ? (
              <>
                <Text style={s.muted}>{strings.forgot.localEmailNote}</Text>
                <Button
                  kind="secondary"
                  title={strings.forgot.openLink}
                  onPress={() => openLink(local.link!)}
                />
              </>
            ) : (
              <Text style={s.muted}>{strings.forgot.noLocalEmail}</Text>
            )}
          </View>
        )}
        <Link title={strings.forgot.back} onPress={() => router.replace('/sign-in')} />
      </View>
    </AuthShell>
  );
}
