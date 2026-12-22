import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Button } from '../components/Button';
import { s } from '../components/theme';
import { strings } from '../i18n';
import { useConfig } from '../lib/config';
import { api } from '../lib/api';
import { API_URL } from '../lib/env';
import { enablePush, type PushState } from '../lib/push';
import { useMe } from '../lib/useMe';

/** Test-build debug screen (also shown to test users via the debug.screen feature flag later). */
export default function Debug() {
  const { bundle, refresh, error } = useConfig();
  const { me, ent } = useMe();
  const [push, setPush] = useState<PushState | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  useEffect(() => {
    void enablePush(false).then(setPush);
  }, []);
  const pushText =
    push?.status === 'on'
      ? strings.debug.pushOn
      : push?.reason === 'no_project'
        ? strings.debug.pushNoProject
        : push?.reason === 'expo_go_android'
          ? strings.debug.pushExpoGoAndroid
          : push?.reason === 'denied'
            ? strings.debug.pushDenied
            : `${strings.debug.pushOff}${push?.status === 'off' && push.message ? `: ${push.message}` : push?.status === 'off' ? ` (${push.reason})` : ''}`;
  return (
    <ScrollView contentContainerStyle={s.screen}>
      <Text style={s.text}>
        {strings.debug.configVersion}: {bundle?.version ?? '—'}
      </Text>
      <Text style={s.text}>
        {strings.debug.apiUrl}: {API_URL}
      </Text>
      <Text style={s.text}>App {Constants.expoConfig?.version}</Text>
      <Button
        title={strings.debug.testAlert}
        onPress={async () => {
          try {
            const r = await api<{ data: { channel: string; status: string; error: string | null }[] }>(
              'POST',
              '/v1/me/test-alert',
            );
            setSent(
              `${strings.debug.testSent}\n${r.data.map((n) => `${n.channel}: ${n.status}${n.error ? ` (${n.error})` : ''}`).join('\n')}`,
            );
          } catch (e) {
            setSent(e instanceof Error ? e.message : String(e));
          }
        }}
      />
      {sent && <Text style={s.muted}>{sent}</Text>}
      <Text style={s.h2}>{strings.debug.pushToken}</Text>
      <Text style={push?.status === 'on' ? s.ok : s.muted} selectable>
        {pushText}
        {push?.status === 'on' ? `\n${push.token}` : ''}
      </Text>
      {push?.status !== 'on' && (
        <Button
          kind="secondary"
          title={strings.debug.enablePush}
          onPress={() => void enablePush(true).then(setPush)}
        />
      )}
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
