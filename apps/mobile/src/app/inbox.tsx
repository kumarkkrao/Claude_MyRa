import { router, Stack } from 'expo-router';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { Button } from '../components/Button';
import { s } from '../components/theme';
import { strings } from '../i18n';
import { api } from '../lib/api';
import { useLoad, type InboxEntry } from '../lib/items';

/** The bell inbox: every alert, newest first; opening one marks it read and goes to the item. */
export default function Inbox() {
  const { data, error, loading, reload } = useLoad<{ entries: InboxEntry[]; unread: number }>('/v1/inbox');
  const open = async (e: InboxEntry) => {
    if (!e.read_at) await api('POST', '/v1/inbox/read', { ids: [e.id] }).catch(() => undefined);
    const itemId = (e.data.item_id as string | undefined) ?? (e.data.item_ids as string[] | undefined)?.[0];
    const importId = e.data.import_id as string | undefined;
    if (itemId) router.push(`/item/${itemId}`);
    else if (importId) router.push({ pathname: '/add/receipt', params: { id: importId } });
    else void reload();
  };
  return (
    <>
      <Stack.Screen options={{ title: strings.inbox.title }} />
      <FlatList
        contentContainerStyle={s.screen}
        data={data?.entries ?? []}
        keyExtractor={(e) => e.id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
        ListHeaderComponent={
          <View style={{ gap: 8 }}>
            {error && <Text style={s.error}>{error}</Text>}
            {!!data?.unread && (
              <Button
                kind="secondary"
                title={strings.inbox.markAll}
                onPress={async () => {
                  await api('POST', '/v1/inbox/read', { all: true });
                  void reload();
                }}
              />
            )}
            {data && data.entries.length === 0 && <Text style={s.muted}>{strings.inbox.empty}</Text>}
          </View>
        }
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        renderItem={({ item: e }) => (
          <Pressable accessibilityRole="button" onPress={() => void open(e)} style={s.card}>
            <Text style={[s.text, !e.read_at && { fontWeight: '700' }]}>{e.title}</Text>
            <Text style={s.muted}>{e.body}</Text>
            <Text style={s.muted}>{new Date(e.queued_at).toLocaleString()}</Text>
          </Pressable>
        )}
      />
    </>
  );
}
