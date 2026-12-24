import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TextInput, View } from 'react-native';
import { Button } from '../../components/Button';
import { Stars } from '../../components/Reviews';
import { colors, s } from '../../components/theme';
import { strings } from '../../i18n';
import { api } from '../../lib/api';
import { useLoad } from '../../lib/items';
import { statusColor, type FeedbackThread } from './feedback';

const f = strings.feedback;

/** One feedback conversation: messages as bubbles, a reply box and the rating to update. */
export default function FeedbackThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, reload } = useLoad<{ data: FeedbackThread[] }>('/v1/feedback');
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const t = data?.data.find((x) => x.id === id);
  if (!t)
    return (
      <View style={s.screen}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  return (
    <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[s.h2, { marginTop: 0, flex: 1 }]}>{f.topics[t.category] ?? t.category}</Text>
        <Text style={{ color: statusColor(t.status), fontWeight: '600' }}>{f.status[t.status]}</Text>
      </View>
      {t.messages.map((m) => {
        const mine = m.author === 'user';
        return (
          <View
            key={m.id}
            style={{
              alignSelf: mine ? 'flex-end' : 'flex-start',
              maxWidth: '85%',
              backgroundColor: mine ? colors.accent : colors.surface,
              borderRadius: 16,
              borderBottomRightRadius: mine ? 4 : 16,
              borderBottomLeftRadius: mine ? 16 : 4,
              padding: 12,
              gap: 4,
              borderWidth: mine ? 0 : 1,
              borderColor: colors.line,
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: '700',
                color: mine ? 'rgba(255,255,255,0.8)' : colors.accent,
              }}
            >
              {mine ? f.you : f.staff}
            </Text>
            <Text style={{ fontSize: 16, color: mine ? '#fff' : colors.fg }} selectable>
              {m.body}
            </Text>
            <Text style={{ fontSize: 11, color: mine ? 'rgba(255,255,255,0.7)' : colors.muted }}>
              {new Date(m.created_at).toLocaleString()}
            </Text>
          </View>
        );
      })}
      <TextInput
        style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]}
        value={reply}
        onChangeText={setReply}
        placeholder={f.replyPlaceholder}
        multiline
        maxLength={4000}
      />
      <Button
        icon="send-outline"
        title={f.reply}
        busy={busy}
        disabled={!reply.trim()}
        onPress={async () => {
          setBusy(true);
          try {
            await api('POST', `/v1/feedback/${t.id}/messages`, { message: reply.trim() });
            setReply('');
            await reload();
          } finally {
            setBusy(false);
          }
        }}
      />
      <View style={[s.card, { gap: 8, alignItems: 'center', marginTop: 8 }]}>
        <Text style={s.section}>{f.changeRating}</Text>
        <Stars
          value={t.rating}
          size={32}
          onChange={async (n) => {
            await api('PUT', `/v1/feedback/${t.id}/rating`, { rating: n });
            await reload();
          }}
        />
        <Text style={s.muted}>{f.ratingNow.replace('{n}', String(t.rating))}</Text>
      </View>
    </ScrollView>
  );
}
