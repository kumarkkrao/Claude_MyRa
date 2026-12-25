import { useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { strings } from '../i18n';
import type { Provider, SignInResult } from '../lib/auth';
import { useSession } from '../lib/session';
import { Button } from './Button';
import { colors, s } from './theme';
import { Icon } from './ui';

/** After any sign-in: keep a token from the local service, then open the app. */
export function useFinishSignIn() {
  const { signInWithToken } = useSession();
  return async (r: SignInResult | null) => {
    if (!r || r.kind !== 'signed_in') return;
    if (r.issued) await signInWithToken(r.issued.token, r.issued.remember);
    router.replace('/home');
  };
}

/** The frame of the sign-in screens: logo, name and a narrow column. */
export function AuthShell({ children, subtitle }: { children: ReactNode; subtitle?: string }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={[
          s.screen,
          { maxWidth: 440, width: '100%', alignSelf: 'center', justifyContent: 'center' },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              backgroundColor: colors.accent,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="shield-checkmark" size={34} color="#fff" />
          </View>
          <Text style={[s.h1, { fontSize: 30 }]} accessibilityRole="header">
            {strings.appName}
          </Text>
          <Text style={[s.muted, { textAlign: 'center' }]}>{subtitle ?? strings.tagline}</Text>
        </View>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Field({
  label,
  hint,
  ...input
}: React.ComponentProps<typeof TextInput> & { label: string; hint?: string }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={[s.text, { fontWeight: '600' }]}>{label}</Text>
      <TextInput accessibilityLabel={label} style={s.input} {...input} />
      {hint ? <Text style={[s.muted, { fontSize: 13 }]}>{hint}</Text> : null}
    </View>
  );
}

/** A password box with show / hide. */
export function PasswordField({
  label,
  value,
  onChangeText,
  hint,
  newPassword,
  onSubmitEditing,
}: {
  label: string;
  value: string;
  onChangeText(v: string): void;
  hint?: string;
  newPassword?: boolean;
  onSubmitEditing?(): void;
}) {
  const [shown, setShown] = useState(false);
  return (
    <View style={{ gap: 4 }}>
      <Text style={[s.text, { fontWeight: '600' }]}>{label}</Text>
      <View style={{ justifyContent: 'center' }}>
        <TextInput
          accessibilityLabel={label}
          style={[s.input, { paddingRight: 48 }]}
          secureTextEntry={!shown}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={newPassword ? 'new-password' : 'current-password'}
          textContentType={newPassword ? 'newPassword' : 'password'}
          value={value}
          onChangeText={onChangeText}
          onSubmitEditing={onSubmitEditing}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={shown ? strings.signIn.hidePassword : strings.signIn.showPassword}
          onPress={() => setShown(!shown)}
          style={{ position: 'absolute', right: 6, padding: 8 }}
          hitSlop={6}
        >
          <Icon name={shown ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
        </Pressable>
      </View>
      {hint ? <Text style={[s.muted, { fontSize: 13 }]}>{hint}</Text> : null}
    </View>
  );
}

export function Link({
  title,
  onPress,
  align = 'left',
}: {
  title: string;
  onPress(): void;
  align?: 'left' | 'center' | 'right';
}) {
  return (
    <Text
      accessibilityRole="link"
      onPress={onPress}
      style={{ color: colors.accent, fontWeight: '600', textAlign: align, paddingVertical: 4 }}
    >
      {title}
    </Text>
  );
}

export function OrLine() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
      <Text style={s.muted}>{strings.signIn.or}</Text>
      <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
    </View>
  );
}

const PROVIDER = {
  google: { icon: 'logo-google', label: () => strings.signIn.google, name: 'Google' },
  microsoft: { icon: 'logo-microsoft', label: () => strings.signIn.microsoft, name: 'Microsoft' },
} as const;

export const providerName = (p: Provider) => PROVIDER[p].name;

export function ProviderButtons({
  providers,
  onPress,
  busy,
}: {
  providers: Provider[];
  onPress(p: Provider): void;
  busy?: boolean;
}) {
  return (
    <View style={{ gap: 10 }}>
      {providers.map((p) => (
        <Pressable
          key={p}
          accessibilityRole="button"
          disabled={busy}
          onPress={() => onPress(p)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            minHeight: 48,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.line,
            backgroundColor: pressed ? colors.bg : colors.surface,
            opacity: busy ? 0.6 : 1,
          })}
        >
          <Icon name={PROVIDER[p].icon} size={20} color={colors.fg} />
          <Text style={[s.text, { fontWeight: '600' }]}>{PROVIDER[p].label()}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * Local PC only: stands in for the Google / Microsoft account chooser, and says so plainly, so
 * testers can sign in as as many people as they need.
 */
export function TestAccountChooser({
  provider,
  onCancel,
  onChoose,
}: {
  provider: Provider | null;
  onCancel(): void;
  onChoose(email: string, name: string): void;
}) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  if (!provider) return null;
  const n = providerName(provider);
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onCancel}>
      <View
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 20,
        }}
      >
        <View style={[s.card, { gap: 12, width: '100%', maxWidth: 400 }]}>
          <View style={[s.row, { gap: 8 }]}>
            <Icon name={PROVIDER[provider].icon} size={22} color={colors.fg} />
            <Text style={[s.h2, { marginTop: 0 }]}>{strings.signIn.chooserTitle(n)}</Text>
          </View>
          <TestBadge />
          <Text style={s.muted}>{strings.signIn.chooserNote(n)}</Text>
          <Field
            label={strings.signIn.email}
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
            value={email}
            onChangeText={setEmail}
            autoFocus={Platform.OS === 'web'}
          />
          <Field label={strings.signIn.name} value={name} onChangeText={setName} autoComplete="name" />
          <Button
            title={strings.signIn.continue}
            disabled={!/^\S+@\S+\.\S+$/.test(email.trim())}
            onPress={() => onChoose(email, name)}
          />
          <Button kind="secondary" title={strings.signIn.cancel} onPress={onCancel} />
        </View>
      </View>
    </Modal>
  );
}

export function TestBadge() {
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        backgroundColor: colors.warnSoft,
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 3,
      }}
    >
      <Text style={{ color: colors.warn, fontSize: 12, fontWeight: '700' }}>{strings.signIn.localBadge}</Text>
    </View>
  );
}
