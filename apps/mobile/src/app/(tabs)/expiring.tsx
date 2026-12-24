import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, RefreshControl, SectionList, Text, View } from 'react-native';
import { colors, s } from '../../components/theme';
import { CategoryIcon, EmptyState, Icon } from '../../components/ui';
import { strings } from '../../i18n';
import { categoryPath } from '../../lib/categories';
import { useConfig } from '../../lib/config';
import { productLabel, useLoad, type Item } from '../../lib/items';

const today = () => new Date().toISOString().slice(0, 10);
const daysUntil = (date: string) => Math.round((Date.parse(date) - Date.parse(today())) / 86_400_000);

/** What runs out when: items with a date, soonest first, grouped into expired, this week, this month and later. */
export default function Expiring() {
  const { bundle } = useConfig();
  const { data, error, loading, reload } = useLoad<{ data: Item[] }>('/v1/items?status=active');
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  const e = strings.expiring;
  const dated = (data?.data ?? [])
    .map((i) => ({ item: i, date: i.expiry_date ?? i.best_before_date }))
    .filter((x): x is { item: Item; date: string } => !!x.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const groups: [string, (d: number) => boolean][] = [
    [e.expired, (d) => d < 0],
    [e.week, (d) => d >= 0 && d <= 7],
    [e.month, (d) => d > 7 && d <= 31],
    [e.later, (d) => d > 31],
  ];
  const sections = groups
    .map(([title, test]) => ({ title, data: dated.filter((x) => test(daysUntil(x.date))) }))
    .filter((sec) => sec.data.length);
  const iconOf = (categoryId: string) => {
    const c = bundle?.categories.find((x) => x.id === categoryId);
    return c?.icon ?? bundle?.categories.find((x) => x.id === c?.parent_id)?.icon;
  };
  const when = (d: number) =>
    d < 0
      ? e.daysAgo.replace('{n}', String(-d))
      : d === 0
        ? e.today
        : d === 1
          ? e.tomorrow
          : e.inDays.replace('{n}', String(d));

  return (
    <SectionList
      contentContainerStyle={s.screen}
      sections={sections}
      keyExtractor={(x) => x.item.id}
      stickySectionHeadersEnabled={false}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
      ListHeaderComponent={
        <View style={{ gap: 4 }}>
          <Text style={s.h1}>{e.title}</Text>
          <Text style={s.muted}>{e.lead}</Text>
          {error && <Text style={s.error}>{error}</Text>}
          {data && dated.length === 0 && <EmptyState icon="calendar-outline" text={e.empty} />}
        </View>
      }
      renderSectionHeader={({ section }) => (
        <Text style={s.section}>
          {section.title} · {section.data.length}
        </Text>
      )}
      renderItem={({ item: { item, date } }) => {
        const d = daysUntil(date);
        const tone = d < 0 ? colors.danger : d <= 7 ? colors.warn : colors.muted;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${productLabel(item.product)}, ${when(d)}`}
            onPress={() => router.push(`/item/${item.id}`)}
            style={({ pressed }) => [
              s.card,
              { flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <CategoryIcon
              icon={iconOf(item.category_id)}
              size={18}
              tone={d < 0 ? 'danger' : d <= 7 ? 'warn' : 'accent'}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>
                {productLabel(item.product)}
              </Text>
              <Text style={[s.muted, { fontSize: 13 }]} numberOfLines={1}>
                {categoryPath(bundle, item.category_id)}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 2 }}>
              <Text style={{ color: tone, fontWeight: '700' }}>{when(d)}</Text>
              <Text style={[s.muted, { fontSize: 12 }]}>
                {date}
                {item.expiry_estimated && date === item.expiry_date ? ` (${strings.item.estimated})` : ''}
              </Text>
            </View>
            <Icon name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        );
      }}
    />
  );
}
