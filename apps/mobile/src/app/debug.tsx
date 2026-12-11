import Constants from 'expo-constants';
import { ScrollView, Text, View } from 'react-native';
import { Button } from '../components/Button';
import { s } from '../components/theme';
import { strings } from '../i18n';
import { useConfig } from '../lib/config';
import { API_URL } from '../lib/env';
import { useMe } from '../lib/useMe';

/** Test-build debug screen (also shown to test users via the debug.screen feature flag later). */
export default function Debug() {
  const { bundle, refresh, error } = useConfig();
  const { me, ent } = useMe();
  return (
    <ScrollView contentContainerStyle={s.screen}>
      <Text style={s.text}>
        {strings.debug.configVersion}: {bundle?.version ?? '—'}
      </Text>
      <Text style={s.text}>
        {strings.debug.apiUrl}: {API_URL}
      </Text>
      <Text style={s.text}>App {Constants.expoConfig?.version}</Text>
      <Text style={s.muted}>{strings.debug.pushToken}</Text>
      <Button kind="secondary" title={strings.debug.refresh} onPress={() => refresh(true)} />
      {error && <Text style={s.error}>{error}</Text>}
      <Text style={s.h2}>{strings.debug.user}</Text>
      <Text style={s.muted} selectable>
        {me ? JSON.stringify(me, null, 2) : '—'}
      </Text>
      <Text style={s.h2}>{strings.debug.entitlements}</Text>
      <View style={{ gap: 4 }}>
        {ent &&
          Object.entries(ent.features).map(([k, v]) => (
            <Text key={k} style={v.allowed ? s.ok : s.error}>
              {k}: {v.allowed ? 'yes' : v.reason}
              {v.limit !== undefined ? ` (limit ${v.limit ?? '∞'})` : ''}
              {v.viaTrial ? ' · trial' : ''}
            </Text>
          ))}
      </View>
    </ScrollView>
  );
}
