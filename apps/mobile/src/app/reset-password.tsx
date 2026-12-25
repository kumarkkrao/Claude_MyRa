import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { AuthShell, PasswordField } from '../components/AuthParts';
import { Button } from '../components/Button';
import { s } from '../components/theme';
import { strings } from '../i18n';
import { authConfig, authError, resetPassword } from '../lib/auth';
import { useSession } from '../lib/session';

/** Opened from the password-reset email (`?token=` from the local service, `?code=` from Supabase). */
export default function ResetPassword() {
  const { token, code } = useLocalSearchParams<{ token?: string; code?: string }>();
  const { signedIn } = useSession();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [min, setMin] = useState(8);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    authConfig().then(
      (c) => setMin(c.password_min_length),
      () => {},
    );
  }, []);

  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      await resetPassword({ token, code, password });
      setDone(true);
    } catch (e) {
      setError(authError(e));
    } finally {
      setBusy(false);
    }
  };

  const mismatch = confirm.length > 0 && confirm !== password;
  return (
    <AuthShell>
      <View style={[s.card, { gap: 14 }]}>
        <Text style={[s.h2, { marginTop: 0, fontSize: 20 }]} accessibilityRole="header">
          {strings.reset.title}
        </Text>
        {done ? (
          <>
            <Text style={s.text} accessibilityLiveRegion="polite">
              {signedIn ? strings.reset.doneSignedIn : strings.reset.done}
            </Text>
            <Button
              title={signedIn ? strings.reset.toHome : strings.reset.toSignIn}
              onPress={() => router.replace(signedIn ? '/home' : '/sign-in')}
            />
          </>
        ) : !token && !code && !signedIn ? (
          <>
            <Text style={s.error}>{strings.reset.badLink}</Text>
            <Button title={strings.forgot.submit} onPress={() => router.replace('/forgot-password')} />
          </>
        ) : (
          <>
            <PasswordField
              label={strings.reset.password}
              hint={strings.signUp.passwordHint(min)}
              value={password}
              onChangeText={setPassword}
              newPassword
            />
            <PasswordField
              label={strings.reset.confirm}
              value={confirm}
              onChangeText={setConfirm}
              newPassword
            />
            {mismatch && <Text style={s.error}>{strings.signUp.mismatch}</Text>}
            {error ? <Text style={s.error}>{error}</Text> : null}
            <Button
              title={strings.reset.submit}
              onPress={save}
              disabled={busy || password.length < min || confirm !== password}
            />
          </>
        )}
      </View>
    </AuthShell>
  );
}
