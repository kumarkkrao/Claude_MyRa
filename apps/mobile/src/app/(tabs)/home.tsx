import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../../components/Button';
import { LevelBadge } from '../../components/LevelBadge';
import { colors, MAX_WIDTH, s } from '../../components/theme';
import { CategoryIcon, EmptyState, Icon, useColumns } from '../../components/ui';
import { Toggle } from '../../components/Toggle';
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
  const [sheet, setSheet] = useState(false);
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
  const attention = (counts.exact ?? 0) + toCheck;

  return (
    <>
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
            {attention > 0 && filter === 'all' && (
              <Pressable
                accessibilityRole="button"
                onPress={() => setFilter(counts.exact ? 'exact' : 'check')}
                style={[
                  s.card,
                  {
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    paddingVertical: 12,
                    backgroundColor: counts.exact ? colors.dangerSoft : colors.warnSoft,
                    borderColor: counts.exact ? '#f3c1bb' : '#f0c36d',
                  },
                ]}
              >
                <Icon
                  name="alert-circle-outline"
                  size={22}
                  color={counts.exact ? colors.danger : colors.warn}
                />
                <Text style={[s.text, { flex: 1, fontWeight: '600' }]}>
                  {counts.exact
                    ? strings.items.recalledBanner.replace('{count}', String(counts.exact))
                    : strings.items.checkBanner.replace('{count}', String(toCheck))}
                </Text>
                <Text style={{ color: colors.accent, fontWeight: '700' }}>{strings.items.show}</Text>
              </Pressable>
            )}
            {all.length > 0 && (
              <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                <View
                  style={[
                    s.input,
                    {
                      flex: 1,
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
                      accessibilityLabel={strings.items.clear}
                      onPress={() => setQuery('')}
                    >
                      <Icon name="close-circle" size={18} color={colors.muted} />
                    </Pressable>
                  )}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={strings.items.filter}
                  onPress={() => setSheet(true)}
                  style={[
                    s.secondary,
                    { width: 48, height: 48, padding: 0, borderRadius: 24 },
                    (filter !== 'all' || showDone) && {
                      backgroundColor: colors.accent,
                      borderColor: colors.accent,
                    },
                  ]}
                >
                  <Icon
                    name="options-outline"
                    size={22}
                    color={filter !== 'all' || showDone ? '#fff' : colors.accent}
                  />
                </Pressable>
              </View>
            )}
            {(filter !== 'all' || showDone) && (
              <View style={s.row}>
                {filter !== 'all' && (
                  <ActiveChip
                    label={`${strings.home.filters[filter]} · ${filter === 'check' ? toCheck : (counts[filter] ?? 0)}`}
                    onClear={() => setFilter('all')}
                  />
                )}
                {showDone && <ActiveChip label={strings.items.withDone} onClear={() => setShowDone(false)} />}
              </View>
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
      />
      <FilterSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        filter={filter}
        setFilter={setFilter}
        counts={{ ...counts, check: toCheck }}
        showDone={showDone}
        setShowDone={setShowDone}
      />
    </>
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

function ActiveChip({ label, onClear }: { label: string; onClear(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${strings.items.clear}`}
      onPress={onClear}
      style={[s.chip, s.chipOn, { flexDirection: 'row', alignItems: 'center', gap: 6 }]}
    >
      <Text style={{ color: '#fff', fontWeight: '700' }}>{label}</Text>
      <Icon name="close" size={16} color="#fff" />
    </Pressable>
  );
}

/** The filter panel that slides up from the bottom: one choice of what to show, and used-up items on or off. */
function FilterSheet({
  visible,
  onClose,
  filter,
  setFilter,
  counts,
  showDone,
  setShowDone,
}: {
  visible: boolean;
  onClose(): void;
  filter: string;
  setFilter(f: string): void;
  counts: Record<string, number>;
  showDone: boolean;
  setShowDone(v: boolean): void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={strings.items.done}
        onPress={onClose}
        style={{ flex: 1, backgroundColor: 'rgba(16,24,40,0.35)' }}
      />
      <View
        style={{
          backgroundColor: colors.surface,
          borderTopLeftRadius: 20,
          borderTopRightRadius: 20,
          padding: 16,
          paddingBottom: 16 + insets.bottom,
          gap: 4,
          width: '100%',
          maxWidth: MAX_WIDTH,
          alignSelf: 'center',
        }}
      >
        <View
          style={{
            alignSelf: 'center',
            width: 40,
            height: 4,
            borderRadius: 2,
            backgroundColor: colors.line,
            marginBottom: 8,
          }}
        />
        <Text style={[s.h2, { marginTop: 0, marginBottom: 4 }]}>{strings.items.showOnly}</Text>
        <View accessibilityRole="radiogroup">
          {FILTERS.map((f) => {
            const on = f === filter;
            const n = counts[f] ?? 0;
            return (
              <Pressable
                key={f}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  setFilter(f);
                  onClose();
                }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingVertical: 12,
                  paddingHorizontal: 8,
                  borderRadius: 10,
                  backgroundColor: on ? colors.accentSoft : pressed ? '#f2f4f7' : 'transparent',
                })}
              >
                <Icon
                  name={on ? 'radio-button-on' : 'radio-button-off'}
                  size={22}
                  color={on ? colors.accent : colors.muted}
                />
                <Text style={[s.text, { flex: 1, fontWeight: on ? '700' : '400' }]}>
                  {strings.home.filters[f]}
                </Text>
                <Text
                  style={[
                    s.muted,
                    n > 0 && f === 'exact' ? { color: colors.danger, fontWeight: '700' } : null,
                  ]}
                >
                  {n}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View
          style={{ borderTopWidth: 1, borderTopColor: colors.line, marginTop: 8, paddingTop: 12, gap: 12 }}
        >
          <Toggle label={strings.home.showDone} value={showDone} onChange={setShowDone} />
          <Button title={strings.items.done} onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}
