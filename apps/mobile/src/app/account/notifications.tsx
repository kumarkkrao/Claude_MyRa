import { useEffect, useState } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import { Button } from '../../components/Button';
import { colors, s } from '../../components/theme';
import { strings } from '../../i18n';
import { api } from '../../lib/api';
import { enablePush, type PushState } from '../../lib/push';

interface Pref {
  event_type: string;
  channel: 'push' | 'email';
  enabled: boolean;
}

/** Push and email on or off for each kind of alert, and push on this phone. The Alerts tab always gets them. */
export default function NotificationSettings() {
  const n = strings.notifications;
  const [prefs, setPrefs] = useState<Pref[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [push, setPush] = useState<PushState | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  useEffect(() => {
    api<{ data: Pref[] }>('GET', '/v1/me/notification-preferences').then(
      (r) => setPrefs(r.data),
      (e) => setErr(e instanceof Error ? e.message : String(e)),
    );
    void enablePush(false).then(setPush);
  }, []);
  const set = async (p: Pref, enabled: boolean) => {
    setPrefs((all) => all?.map((x) => (x === p ? { ...x, enabled } : x)) ?? null);
    try {
      const r = await api<{ data: Pref[] }>('PUT', '/v1/me/notification-preferences', {
        preferences: [{ event_type: p.event_type, channel: p.channel, enabled }],
      });
      setPrefs(r.data);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const events = [...new Set((prefs ?? []).map((p) => p.event_type))];
  const pushText =
    push?.status === 'on'
      ? strings.debug.pushOn
      : push?.reason === 'no_project'
        ? strings.debug.pushNoProject
        : push?.reason === 'expo_go_android'
          ? strings.debug.pushExpoGoAndroid
          : push?.reason === 'denied'
            ? strings.debug.pushDenied
            : strings.debug.pushOff;

  return (
    <ScrollView contentContainerStyle={s.screen}>
      <Text style={s.muted}>{n.lead}</Text>
      {err && <Text style={s.error}>{err}</Text>}
      <View style={[s.card, { padding: 0, gap: 0, overflow: 'hidden' }]}>
        <View style={[row, { paddingVertical: 10, backgroundColor: '#f8f9fb' }]}>
          <Text style={[s.muted, { flex: 1, fontWeight: '700' }]} />
          <Text style={[s.muted, col, { fontWeight: '700' }]}>{n.push}</Text>
          <Text style={[s.muted, col, { fontWeight: '700' }]}>{n.email}</Text>
        </View>
        {events.map((e, i) => (
          <View key={e} style={[row, i === events.length - 1 && { borderBottomWidth: 0 }]}>
            <View style={{ flex: 1, gap: 2, paddingRight: 8 }}>
              <Text style={[s.text, { fontWeight: '600' }]}>{n.events[e] ?? e}</Text>
              {n.eventHelp[e] && <Text style={[s.muted, { fontSize: 13 }]}>{n.eventHelp[e]}</Text>}
            </View>
            {(['push', 'email'] as const).map((ch) => {
              const p = prefs!.find((x) => x.event_type === e && x.channel === ch)!;
              return (
                <View key={ch} style={col}>
                  <Switch
                    value={p.enabled}
                    onValueChange={(v) => void set(p, v)}
                    accessibilityLabel={`${n.events[e] ?? e}: ${ch === 'push' ? n.push : n.email}`}
                    trackColor={{ true: colors.accent, false: '#d0d5dd' }}
                  />
                </View>
              );
            })}
          </View>
        ))}
      </View>
      <Text style={s.muted}>{n.sms}</Text>

      <Text style={s.section}>{n.thisPhone}</Text>
      <View style={[s.card, { gap: 10 }]}>
        <Text style={push?.status === 'on' ? s.ok : s.muted}>{pushText}</Text>
        {push?.status !== 'on' && push?.reason !== 'expo_go_android' && push?.reason !== 'no_project' && (
          <Button
            icon="notifications-outline"
            title={strings.debug.enablePush}
            onPress={() => void enablePush(true).then(setPush)}
          />
        )}
        <Button
          kind="secondary"
          icon="paper-plane-outline"
          title={strings.debug.testAlert}
          onPress={async () => {
            try {
              await api('POST', '/v1/me/test-alert');
              setSent(strings.debug.testSent);
            } catch (e) {
              setSent(e instanceof Error ? e.message : String(e));
            }
          }}
        />
        {sent && <Text style={s.muted}>{sent}</Text>}
      </View>
    </ScrollView>
  );
}

const row = {
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  paddingHorizontal: 16,
  paddingVertical: 12,
  borderBottomWidth: 1,
  borderBottomColor: colors.line,
};
const col = { width: 64, alignItems: 'center' as const, textAlign: 'center' as const };
