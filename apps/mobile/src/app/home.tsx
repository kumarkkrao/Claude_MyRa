import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { Bell, LevelBadge } from '../components/Bell';
import { Button } from '../components/Button';
import { s } from '../components/theme';
import { strings } from '../i18n';
import { productLabel, useLoad, type Item } from '../lib/items';
import { enablePush, onNotificationTap } from '../lib/push';
import { useSession } from '../lib/session';
import { useMe } from '../lib/useMe';

export default function Home() {
  const { me, ent, error: meError } = useMe();
  const { signOut } = useSession();
  const [showDone, setShowDone] = useState(false);
  const { data, error, loading, reload } = useLoad<{ data: Item[] }>(
    showDone ? '/v1/items' : '/v1/items?status=active',
  );
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  useEffect(() => {
    // Quietly register for push if the user already allowed it; the debug screen asks.
    void enablePush(false);
    return onNotificationTap((path) => router.push(path));
  }, []);
  const items = data?.data ?? [];
  return (
    <>
      <Stack.Screen options={{ title: strings.home.title, headerRight: () => <Bell /> }} />
      <FlatList
        contentContainerStyle={s.screen}
        data={items}
        keyExtractor={(i) => i.id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
        ListHeaderComponent={
          <View style={{ gap: 8 }}>
            {me && <Text style={s.muted}>{me.user.email ?? me.user.id}</Text>}
            {ent?.trial_all_features && <Text style={s.ok}>{strings.home.trial}</Text>}
            <Button title={strings.home.add} onPress={() => router.push('/add')} />
            <Button
              kind="secondary"
              title={strings.home.addFromRecall}
              onPress={() => router.push('/add/recall')}
            />
            {(error || meError) && <Text style={s.error}>{error ?? meError}</Text>}
            {data && items.length === 0 && <Text style={s.muted}>{strings.home.empty}</Text>}
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/item/${item.id}`)}
            style={[s.card, item.status !== 'active' && { opacity: 0.6 }]}
          >
            <Text style={s.text}>{productLabel(item.product)}</Text>
            {item.top_match && <LevelBadge level={item.top_match.level} />}
            {item.top_match && (
              <Text style={s.muted} numberOfLines={2}>
                {item.top_match.recall_title}
              </Text>
            )}
            {item.top_match && strings.levelHint[item.top_match.level] && (
              <Text style={[s.muted, { fontWeight: '600' }]}>{strings.levelHint[item.top_match.level]}</Text>
            )}
            <View style={s.row}>
              {item.expiry_date && (
                <Text style={s.muted}>
                  {strings.home.expires} {item.expiry_date}
                  {item.expiry_estimated ? ` (${strings.item.estimated})` : ''}
                </Text>
              )}
              {item.next_reminder_on && (
                <Text style={s.muted}>
                  · {strings.home.remind} {item.next_reminder_on}
                </Text>
              )}
              {item.status === 'used' && <Text style={s.muted}>· {strings.home.used}</Text>}
              {item.status === 'discarded' && <Text style={s.muted}>· {strings.home.discarded}</Text>}
            </View>
          </Pressable>
        )}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        ListFooterComponent={
          <View style={{ gap: 8, marginTop: 16 }}>
            <Button
              kind="secondary"
              title={showDone ? strings.home.hideDone : strings.home.showDone}
              onPress={() => setShowDone(!showDone)}
            />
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
        }
      />
    </>
  );
}
