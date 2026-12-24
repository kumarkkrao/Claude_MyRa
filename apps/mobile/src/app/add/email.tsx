import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Share, Text, TextInput, View } from 'react-native';
import { Button } from '../../components/Button';
import { colors, s } from '../../components/theme';
import { strings } from '../../i18n';
import { api } from '../../lib/api';

interface ImportSummary {
  id: string;
  store: string | null;
  date: string | null;
  subject: string | null;
  lines: number;
  added: number;
  created_at: string;
}

/**
 * Add from an order email: forward order confirmations to your own import address (works once
 * MERA's mail service is set up), or paste one here. Each order opens the same list as a receipt,
 * to add its products one by one.
 */
export default function OrderEmail() {
  const [address, setAddress] = useState<string | null>(null);
  const [orders, setOrders] = useState<ImportSummary[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, list] = await Promise.all([
        api<{ address: string }>('GET', '/v1/imports/email-address'),
        api<{ data: ImportSummary[] }>('GET', '/v1/imports?kind=email'),
      ]);
      setAddress(a.address);
      setOrders(list.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const read = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: string }>('POST', '/v1/imports/email', { text });
      setText('');
      router.push({ pathname: '/add/receipt', params: { id: r.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: strings.email.title }} />
      <Text style={s.h2}>{strings.email.forwardTitle}</Text>
      <Text style={s.muted}>{strings.email.forwardHelp}</Text>
      {address && (
        <View style={s.card}>
          <Text selectable style={[s.text, { fontWeight: '600' }]} accessibilityLabel={strings.email.address}>
            {address}
          </Text>
          <View style={s.row}>
            <Button
              kind="secondary"
              title={strings.email.share}
              onPress={() => void Share.share({ message: address })}
            />
            <Button
              kind="secondary"
              title={strings.email.newAddress}
              onPress={async () => {
                const r = await api<{ address: string }>('POST', '/v1/imports/email-address/rotate');
                setAddress(r.address);
              }}
            />
          </View>
          <Text style={s.muted}>{strings.email.notLive}</Text>
        </View>
      )}
      <Text style={s.h2}>{strings.email.pasteTitle}</Text>
      <Text style={s.muted}>{strings.email.pasteHelp}</Text>
      <TextInput
        style={[s.input, { minHeight: 140, textAlignVertical: 'top' }]}
        multiline
        placeholder={strings.email.pastePlaceholder}
        value={text}
        onChangeText={setText}
        accessibilityLabel={strings.email.pasteTitle}
      />
      <Button
        title={strings.email.read}
        disabled={busy || text.trim().length < 20}
        onPress={() => void read()}
      />
      {busy && (
        <View style={s.row}>
          <ActivityIndicator />
          <Text style={s.text}>{strings.email.reading}</Text>
        </View>
      )}
      {error && <Text style={s.error}>{error}</Text>}
      {orders.length > 0 && <Text style={s.h2}>{strings.email.recent}</Text>}
      {orders.map((o) => (
        <Pressable
          key={o.id}
          accessibilityRole="button"
          style={s.card}
          onPress={() => router.push({ pathname: '/add/receipt', params: { id: o.id } })}
        >
          <Text style={s.text}>
            {o.store ?? o.subject ?? strings.email.order} · {o.date ?? o.created_at.slice(0, 10)}
          </Text>
          <Text style={o.added === o.lines ? s.ok : { color: colors.accent, fontSize: 14 }}>
            {strings.email.progress.replace('{added}', String(o.added)).replace('{lines}', String(o.lines))}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
