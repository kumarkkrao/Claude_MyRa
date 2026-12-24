import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { Button } from '../components/Button';
import { colors, s } from '../components/theme';
import { EmptyState, Icon, type IconName } from '../components/ui';
import { strings } from '../i18n';
import { api } from '../lib/api';
import { useLoad, type InboxEntry } from '../lib/items';
import { useUnread } from '../lib/unread';

/** What each kind of alert looks like in the list. */
function look(type: string): { icon: IconName; color: string; bg: string } {
  if (type.startsWith('recall.exact'))
    return { icon: 'alert-circle', color: colors.danger, bg: colors.dangerSoft };
  if (type.startsWith('recall')) return { icon: 'warning-outline', color: colors.warn, bg: colors.warnSoft };
  if (type.startsWith('expiry')) return { icon: 'time-outline', color: colors.accent, bg: colors.accentSoft };
  if (type.startsWith('coupon'))
    return { icon: 'pricetag-outline', color: colors.accent, bg: colors.accentSoft };
  if (type.startsWith('feedback'))
    return { icon: 'chatbubble-ellipses-outline', color: colors.accent, bg: colors.accentSoft };
  if (type.startsWith('import'))
    return { icon: 'mail-open-outline', color: colors.accent, bg: colors.accentSoft };
  return { icon: 'notifications-outline', color: colors.accent, bg: colors.accentSoft };
}

/** The Alerts tab: every alert, newest first; opening one marks it read and goes to the item. */
export default function Inbox() {
  const { data, error, loading, reload } = useLoad<{ entries: InboxEntry[]; unread: number }>('/v1/inbox');
  const { refresh } = useUnread();
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  const open = async (e: InboxEntry) => {
    if (!e.read_at) {
      await api('POST', '/v1/inbox/read', { ids: [e.id] }).catch(() => undefined);
      refresh();
    }
    const itemId = (e.data.item_id as string | undefined) ?? (e.data.item_ids as string[] | undefined)?.[0];
    const importId = e.data.import_id as string | undefined;
    if (e.event_type === 'coupon.offer' && e.data.coupon_id)
      router.push(`/coupon/${e.data.coupon_id as string}`);
    else if (e.event_type === 'feedback.reply' && e.data.feedback_id)
      router.push(`/account/feedback-thread?id=${e.data.feedback_id as string}`);
    else if (itemId) router.push(`/item/${itemId}`);
    else if (importId) router.push({ pathname: '/add/receipt', params: { id: importId } });
    else void reload();
  };
  return (
    <FlatList
      contentContainerStyle={s.screen}
      data={data?.entries ?? []}
      keyExtractor={(e) => e.id}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          {error && <Text style={s.error}>{error}</Text>}
          {!!data?.unread && (
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={s.muted}>{strings.inbox.unreadCount.replace('{count}', String(data.unread))}</Text>
              <Button
                kind="secondary"
                icon="checkmark-done-outline"
                title={strings.inbox.markAll}
                onPress={async () => {
                  await api('POST', '/v1/inbox/read', { all: true });
                  refresh();
                  void reload();
                }}
              />
            </View>
          )}
          {data && data.entries.length === 0 && (
            <EmptyState icon="notifications-outline" text={strings.inbox.empty} />
          )}
        </View>
      }
      renderItem={({ item: e }) => {
        const l = look(e.event_type);
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${e.read_at ? '' : 'Unread. '}${e.title}`}
            onPress={() => void open(e)}
            style={({ pressed }) => [
              s.card,
              { flexDirection: 'row', gap: 12, alignItems: 'flex-start', opacity: pressed ? 0.85 : 1 },
              !e.read_at && { borderLeftWidth: 4, borderLeftColor: l.color },
            ]}
          >
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: l.bg,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name={l.icon} size={20} color={l.color} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[s.text, { fontWeight: e.read_at ? '500' : '700' }]}>{e.title}</Text>
              <Text style={s.muted}>{e.body}</Text>
              <Text style={[s.muted, { fontSize: 12 }]}>{new Date(e.queued_at).toLocaleString()}</Text>
            </View>
          </Pressable>
        );
      }}
    />
  );
}
