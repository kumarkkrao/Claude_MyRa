import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { Bell, LevelBadge } from '../components/Bell';
import { Button } from '../components/Button';
import { colors, s } from '../components/theme';
import { strings } from '../i18n';
import { categoryPath } from '../lib/categories';
import { useConfig } from '../lib/config';
import { productLabel, useLoad, type Item } from '../lib/items';
import { enablePush, onNotificationTap } from '../lib/push';
import { useSession } from '../lib/session';
import { useMe } from '../lib/useMe';

export default function Home() {
  const { me, ent, error: meError } = useMe();
  const { signOut } = useSession();
  const { bundle } = useConfig();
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
  const [filter, setFilter] = useState('all');
  const all = data?.data ?? [];
  const counts: Record<string, number> = { all: all.length };
  for (const i of all)
    for (const f of FILTERS) if (f !== 'all' && inFilter(i, f)) counts[f] = (counts[f] ?? 0) + 1;
  // Most urgent first: recalled, then probably, then possible, then the nearest expiry.
  const items = all.filter((i) => inFilter(i, filter)).sort(byUrgency);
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
            <Button kind="secondary" title={strings.home.scan} onPress={() => router.push('/add/scan')} />
            <Button
              kind="secondary"
              title={strings.home.receipt}
              onPress={() => router.push('/add/receipt')}
            />
            <Button kind="secondary" title={strings.home.email} onPress={() => router.push('/add/email')} />
            <Button
              kind="secondary"
              title={strings.home.addFromRecall}
              onPress={() => router.push('/add/recall')}
            />
            {(error || meError) && <Text style={s.error}>{error ?? meError}</Text>}
            {all.length > 0 && (
              <View style={s.row} accessibilityRole="tablist">
                {FILTERS.filter((f) => f === 'all' || counts[f]).map((f) => {
                  const on = f === filter;
                  return (
                    <Pressable
                      key={f}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: on }}
                      onPress={() => setFilter(f)}
                      style={[s.chip, on && s.chipOn]}
                    >
                      <Text style={{ color: on ? '#fff' : colors.fg }}>
                        {strings.home.filters[f]} ({counts[f] ?? 0})
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            {all.length > 0 && items.length === 0 && <Text style={s.muted}>{strings.home.noneInFilter}</Text>}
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
            <Text style={s.muted}>{categoryPath(bundle, item.category_id)}</Text>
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

const FILTERS = ['all', 'exact', 'likely', 'possible', 'not_affected', 'expiring'] as const;
const RANK: Record<string, number> = { exact: 0, likely: 1, possible: 2, community: 3, not_affected: 5 };
const SOON_DAYS = 7;

function daysUntil(date: string | null): number | null {
  return date
    ? Math.round((Date.parse(date) - Date.parse(new Date().toISOString().slice(0, 10))) / 86_400_000)
    : null;
}

function inFilter(i: Item, f: string): boolean {
  if (f === 'all') return true;
  if (f === 'expiring') {
    const d = daysUntil(i.expiry_date);
    return d !== null && d <= SOON_DAYS;
  }
  return i.top_match?.level === f;
}

function byUrgency(a: Item, b: Item): number {
  const r = (i: Item) => (i.top_match ? (RANK[i.top_match.level] ?? 4) : 4);
  if (r(a) !== r(b)) return r(a) - r(b);
  return (daysUntil(a.expiry_date) ?? 1e9) - (daysUntil(b.expiry_date) ?? 1e9);
}
