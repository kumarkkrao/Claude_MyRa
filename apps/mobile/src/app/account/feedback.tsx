import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { Button } from '../../components/Button';
import { Stars } from '../../components/Reviews';
import { colors, s } from '../../components/theme';
import { Icon } from '../../components/ui';
import { strings } from '../../i18n';
import { api } from '../../lib/api';
import { useConfig } from '../../lib/config';
import { useLoad } from '../../lib/items';

export interface FeedbackThread {
  id: string;
  category: string;
  first_rating: number;
  rating: number;
  status: 'open' | 'answered' | 'resolved';
  created_at: string;
  last_message_at: string;
  messages: { id: string; author: 'user' | 'staff'; body: string; created_at: string }[];
}

const f = strings.feedback;
export const statusColor = (st: string) =>
  st === 'answered' ? colors.accent : st === 'resolved' ? colors.ok : colors.muted;

/** Feedback: rate MERA and say why; earlier conversations with MERA support below. */
export default function FeedbackScreen() {
  const { bundle } = useConfig();
  const { data, loading, reload } = useLoad<{ data: FeedbackThread[] }>('/v1/feedback');
  const topics = ((bundle?.settings.feedback as { categories?: string[] } | undefined)?.categories ?? [
    'app',
    'recalls',
    'reminders',
    'products',
    'coupons',
    'other',
  ]) as string[];
  const [rating, setRating] = useState(0);
  const [topic, setTopic] = useState('app');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  const send = async () => {
    setBusy(true);
    setNote(null);
    try {
      await api('POST', '/v1/feedback', { rating, category: topic, message: message.trim() });
      setRating(0);
      setMessage('');
      setNote({ ok: true, text: f.sent });
      void reload();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : strings.errors.generic });
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScrollView
      contentContainerStyle={s.screen}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
    >
      <Text style={s.muted}>{f.intro}</Text>
      <View style={[s.card, { gap: 12 }]}>
        <Text style={s.section}>{f.rating}</Text>
        <View style={{ alignItems: 'center' }}>
          <Stars value={rating} size={36} onChange={setRating} />
        </View>
        <Text style={s.section}>{f.topic}</Text>
        <View style={s.row}>
          {topics.map((k) => (
            <Pressable
              key={k}
              accessibilityRole="radio"
              accessibilityState={{ selected: topic === k }}
              onPress={() => setTopic(k)}
              style={[s.chip, topic === k && s.chipOn]}
            >
              <Text style={{ color: topic === k ? '#fff' : colors.fg }}>{f.topics[k] ?? k}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={s.section}>{f.message}</Text>
        <TextInput
          style={[s.input, { minHeight: 110, textAlignVertical: 'top' }]}
          value={message}
          onChangeText={setMessage}
          placeholder={f.messagePlaceholder}
          multiline
          maxLength={4000}
        />
        {note && <Text style={note.ok ? s.ok : s.error}>{note.text}</Text>}
        <Button
          icon="send-outline"
          title={f.send}
          busy={busy}
          disabled={!rating || !message.trim()}
          onPress={() => void send()}
        />
      </View>

      {!!data?.data.length && <Text style={s.section}>{f.yours}</Text>}
      {data?.data.map((t) => {
        const last = t.messages[t.messages.length - 1];
        return (
          <Pressable
            key={t.id}
            accessibilityRole="button"
            onPress={() => router.push(`/account/feedback-thread?id=${t.id}`)}
            style={({ pressed }) => [s.card, { gap: 6, opacity: pressed ? 0.85 : 1 }]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[s.text, { fontWeight: '600', flex: 1 }]}>
                {f.topics[t.category] ?? t.category}
              </Text>
              <Stars value={t.rating} size={14} />
            </View>
            <Text style={s.muted} numberOfLines={2}>
              {last?.author === 'staff' ? `${f.staff}: ` : ''}
              {last?.body}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon
                name={
                  t.status === 'answered'
                    ? 'chatbubble-ellipses'
                    : t.status === 'resolved'
                      ? 'checkmark-circle'
                      : 'time-outline'
                }
                size={14}
                color={statusColor(t.status)}
              />
              <Text style={{ fontSize: 13, color: statusColor(t.status), fontWeight: '600' }}>
                {f.status[t.status]}
              </Text>
              <Text style={[s.muted, { fontSize: 13 }]}>
                · {new Date(t.last_message_at).toLocaleDateString()}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
