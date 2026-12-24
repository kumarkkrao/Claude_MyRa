import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Button } from '../../components/Button';
import { LevelBadge } from '../../components/LevelBadge';
import { colors, MAX_WIDTH, s } from '../../components/theme';
import { CategoryIcon, EmptyState, Icon, Stat, useColumns } from '../../components/ui';
import { strings } from '../../i18n';
import { categoryPath } from '../../lib/categories';
import { useConfig } from '../../lib/config';
import { productLabel, useLoad, type Item } from '../../lib/items';
import { enablePush, onNotificationTap } from '../../lib/push';
import { useUnread } from '../../lib/unread';
import { useMe } from '../../lib/useMe';

export default function Home() {
  const { me, ent, error: meError } = useMe();
  const { bundle } = useConfig();
  const { refresh: refreshUnread } = useUnread();
  const columns = useColumns();
  const { width } = useWindowDimensions();
  const [showDone, setShowDone] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const { data, error, loading, reload } = useLoad<{ data: Item[] }>(
    showDone ? '/v1/items' : '/v1/items?status=active',
  );
  useFocusEffect(
    useCallback(() => {
      void reload();
      refreshUnread();
    }, [reload, refreshUnread]),
  );
  useEffect(() => {
    // Quietly register for push if the user already allowed it; notification settings ask.
    void enablePush(false);
    return onNotificationTap((path) => router.push(path));
  }, []);

  const all = data?.data ?? [];
  const counts: Record<string, number> = { all: all.length };
  for (const i of all)
    for (const f of FILTERS) if (f !== 'all' && inFilter(i, f)) counts[f] = (counts[f] ?? 0) + 1;
  const q = query.trim().toLowerCase();
  // Most urgent first: recalled, then probably, then possible, then the nearest expiry.
  const items = all
    .filter((i) => inFilter(i, filter))
    .filter((i) => !q || productLabel(i.product).toLowerCase().includes(q))
    .sort(byUrgency);
  const toCheck = (counts.likely ?? 0) + (counts.possible ?? 0);
  const name = me?.user.display_name?.split(' ')[0];
  const iconOf = (categoryId: string) => {
    const c = bundle?.categories.find((x) => x.id === categoryId);
    return c?.icon ?? bundle?.categories.find((x) => x.id === c?.parent_id)?.icon;
  };
  const toggle = (f: string) => setFilter(filter === f ? 'all' : f);

  return (
    <FlatList
      key={columns}
      numColumns={columns}
      contentContainerStyle={s.screen}
      columnWrapperStyle={columns > 1 ? { gap: 12 } : undefined}
      data={items}
      keyExtractor={(i) => i.id}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
      ListHeaderComponent={
        <View style={{ gap: 12, marginBottom: 4 }}>
          <View style={{ gap: 2 }}>
            <Text style={s.h1}>
              {name ? strings.items.greeting.replace('{name}', name) : strings.items.greetingNoName}
            </Text>
            <Text style={s.muted}>
              {strings.items.summary.replace('{count}', String(counts.all))}
              {ent?.trial_all_features ? ` · ${strings.home.trial}` : ''}
            </Text>
          </View>
          {(error || meError) && <Text style={s.error}>{error ?? meError}</Text>}
          {all.length > 0 && (
            <>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Stat
                  value={counts.exact ?? 0}
                  label={strings.items.recalled}
                  tone="danger"
                  selected={filter === 'exact'}
                  onPress={() => toggle('exact')}
                />
                <Stat
                  value={toCheck}
                  label={strings.items.check}
                  tone="warn"
                  selected={filter === 'check'}
                  onPress={() => toggle('check')}
                />
                <Stat
                  value={counts.expiring ?? 0}
                  label={strings.items.expiring}
                  tone="accent"
                  selected={filter === 'expiring'}
                  onPress={() => toggle('expiring')}
                />
              </View>
              <View
                style={[
                  s.input,
                  {
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingVertical: 0,
                    borderRadius: 99,
                  },
                ]}
              >
                <Icon name="search-outline" size={18} color={colors.muted} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={strings.items.search}
                  placeholderTextColor={colors.muted}
                  accessibilityLabel={strings.items.search}
                  style={{ flex: 1, fontSize: 16, color: colors.fg, minHeight: 46 }}
                  returnKeyType="search"
                />
                {!!query && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Clear"
                    onPress={() => setQuery('')}
                  >
                    <Icon name="close-circle" size={18} color={colors.muted} />
                  </Pressable>
                )}
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8 }}
                accessibilityRole="tablist"
              >
                {FILTERS.filter((f) => f === 'all' || f === filter || (f !== 'check' && counts[f])).map(
                  (f) => {
                    const on = f === filter;
                    return (
                      <Pressable
                        key={f}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: on }}
                        onPress={() => setFilter(f)}
                        style={[s.chip, on && s.chipOn]}
                      >
                        <Text style={{ color: on ? '#fff' : colors.fg, fontWeight: on ? '700' : '400' }}>
                          {strings.home.filters[f]} {f === 'check' ? toCheck : (counts[f] ?? 0)}
                        </Text>
                      </Pressable>
                    );
                  },
                )}
              </ScrollView>
            </>
          )}
          {all.length > 0 && items.length === 0 && <Text style={s.muted}>{strings.home.noneInFilter}</Text>}
          {data && all.length === 0 && (
            <EmptyState icon="shield-checkmark-outline" text={strings.home.empty}>
              <Button icon="add" title={strings.items.addFirst} onPress={() => router.push('/new')} />
            </EmptyState>
          )}
        </View>
      }
      renderItem={({ item }) => {
        const level = item.top_match?.level;
        const tone =
          level === 'exact' ? 'danger' : level === 'likely' || level === 'possible' ? 'warn' : 'accent';
        const days = daysUntil(item.expiry_date);
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${productLabel(item.product)}${level ? `, ${strings.levels[level]}` : ''}`}
            onPress={() => router.push(`/item/${item.id}`)}
            style={({ pressed }) => [
              s.card,
              {
                flex: 1,
                flexDirection: 'row',
                gap: 12,
                alignItems: 'flex-start',
                maxWidth: columns > 1 ? (Math.min(width, MAX_WIDTH) - 32 - 12) / 2 : undefined,
              },
              level === 'exact' && { borderColor: '#f3c1bb' },
              item.status !== 'active' && { opacity: 0.6 },
              pressed && { opacity: 0.85 },
            ]}
          >
            <CategoryIcon
              icon={iconOf(item.category_id)}
              size={20}
              tone={item.status !== 'active' ? 'muted' : tone}
            />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>
                {productLabel(item.product)}
              </Text>
              <Text style={[s.muted, { fontSize: 13 }]} numberOfLines={1}>
                {categoryPath(bundle, item.category_id)}
              </Text>
              {level && <LevelBadge level={level} />}
              {item.top_match && level !== 'not_affected' && (
                <Text style={[s.muted, { fontSize: 13 }]} numberOfLines={2}>
                  {item.top_match.recall_title}
                </Text>
              )}
              <View style={[s.row, { gap: 6 }]}>
                {item.expiry_date && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Icon
                      name="time-outline"
                      size={14}
                      color={days !== null && days <= SOON_DAYS ? colors.warn : colors.muted}
                    />
                    <Text
                      style={[
                        s.muted,
                        { fontSize: 13 },
                        days !== null && days <= SOON_DAYS && { color: colors.warn, fontWeight: '600' },
                      ]}
                    >
                      {strings.home.expires} {item.expiry_date}
                      {item.expiry_estimated ? ` (${strings.item.estimated})` : ''}
                    </Text>
                  </View>
                )}
                {item.status === 'used' && <Text style={s.muted}>· {strings.home.used}</Text>}
                {item.status === 'discarded' && <Text style={s.muted}>· {strings.home.discarded}</Text>}
              </View>
            </View>
            <Icon name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        );
      }}
      ListFooterComponent={
        all.length > 0 || showDone ? (
          <View style={{ marginTop: 16 }}>
            <Button
              kind="secondary"
              title={showDone ? strings.home.hideDone : strings.home.showDone}
              onPress={() => setShowDone(!showDone)}
            />
          </View>
        ) : undefined
      }
    />
  );
}

const FILTERS = ['all', 'exact', 'check', 'likely', 'possible', 'not_affected', 'expiring'] as const;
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
  if (f === 'check') return i.top_match?.level === 'likely' || i.top_match?.level === 'possible';
  return i.top_match?.level === f;
}

function byUrgency(a: Item, b: Item): number {
  const r = (i: Item) => (i.top_match ? (RANK[i.top_match.level] ?? 4) : 4);
  if (r(a) !== r(b)) return r(a) - r(b);
  return (daysUntil(a.expiry_date) ?? 1e9) - (daysUntil(b.expiry_date) ?? 1e9);
}
