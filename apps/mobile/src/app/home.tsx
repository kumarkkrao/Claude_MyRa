import { t } from '@mera/config-engine';
import { router } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { Button } from '../components/Button';
import { s } from '../components/theme';
import { language, strings } from '../i18n';
import { useConfig } from '../lib/config';
import { useSession } from '../lib/session';
import { useMe } from '../lib/useMe';

export default function Home() {
  const { bundle, error: configError } = useConfig();
  const { me, ent, error } = useMe();
  const { signOut } = useSession();
  const roots = bundle?.categories.filter((c) => !c.parent_id && c.is_active) ?? [];

  return (
    <ScrollView contentContainerStyle={s.screen}>
      <Text style={s.h1} accessibilityRole="header">
        {strings.home.title}
      </Text>
      {me && <Text style={s.muted}>{me.user.email ?? me.user.id}</Text>}
      {ent && (
        <View style={s.card}>
          <Text style={s.text}>
            {strings.home.plan}: {ent.plan_key}
          </Text>
          {ent.trial_all_features && <Text style={s.ok}>{strings.home.trial}</Text>}
        </View>
      )}
      <Text style={s.muted}>{strings.home.empty}</Text>
      <Button title={strings.home.addPreview} onPress={() => router.push('/add')} disabled={!bundle} />
      <Text style={s.h2}>{strings.home.categories}</Text>
      <View style={s.row}>
        {roots.map((c) => (
          <View key={c.id} style={s.chip}>
            <Text>{t(c.name, language, c.key)}</Text>
          </View>
        ))}
      </View>
      {(error || configError) && <Text style={s.error}>{error ?? configError}</Text>}
      <View style={{ gap: 8, marginTop: 16 }}>
        <Button kind="secondary" title={strings.home.debug} onPress={() => router.push('/debug')} />
        <Button
          kind="secondary"
          title={strings.home.signOut}
          onPress={async () => {
            await signOut();
            router.replace('/sign-in');
          }}
        />
      </View>
    </ScrollView>
  );
}
