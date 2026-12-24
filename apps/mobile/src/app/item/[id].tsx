import { buildCategoryForm, t, type CategoryForm } from '@mera/config-engine';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { LevelBadge } from '../../components/LevelBadge';
import { Button } from '../../components/Button';
import { colors, s } from '../../components/theme';
import { CategoryIcon, Icon, Segments } from '../../components/ui';
import { language, strings } from '../../i18n';
import { CouponList, type Coupon } from '../../components/Coupons';
import { ItemPhotos } from '../../components/ItemPhotos';
import { ProductReviewsSection, type ProductReviews } from '../../components/Reviews';
import { api } from '../../lib/api';
import { categoryPath } from '../../lib/categories';
import { confirm } from '../../lib/confirm';
import { useConfig } from '../../lib/config';
import { productLabel, useLoad, type ItemDetail, type Match } from '../../lib/items';

/** Matching types that narrow a product to a batch (lot, serial, dates). */
const BATCH_TYPES = ['LOT', 'SERIAL', 'EXPIRY', 'BEST_BEFORE', 'MANUFACTURED'];

function MatchCard({
  m,
  item,
  form,
  vinCheckUrl,
  onChange,
}: {
  m: Match;
  item: ItemDetail;
  form: CategoryForm | null;
  vinCheckUrl: string | null;
  onChange(): void;
}) {
  const [lot, setLot] = useState(item.lot ?? '');
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      onChange();
    } catch (e) {
      Alert.alert(strings.errors.generic, e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  // What would confirm this match depends on the category: a lot box only where there is a lot field;
  // a vehicle is confirmed by its VIN on the official site.
  const lotField = form?.fields.find((f) => f.attribute.matching_identifier_type === 'LOT');
  const hasBatch = form?.fields.some((f) => BATCH_TYPES.includes(f.attribute.matching_identifier_type ?? ''));
  const vinField = form?.fields.find((f) => f.attribute.matching_identifier_type === 'VIN');
  const vin = vinField ? (item.values[vinField.key] as string | undefined) : undefined;
  const needsLot = m.level === 'likely' && !!lotField && !m.matched_fields.includes('lot');
  const help =
    m.level === 'likely' && vinField
      ? strings.levelHelp.likelyVehicle
      : m.level === 'likely' && !hasBatch
        ? strings.levelHelp.likelyNoBatch
        : strings.levelHelp[m.level];
  return (
    <View
      style={[
        s.card,
        { borderLeftWidth: 4, borderLeftColor: m.level === 'exact' ? colors.danger : colors.warn },
      ]}
    >
      <LevelBadge level={m.level} />
      {help && <Text style={s.text}>{help}</Text>}
      <Text style={[s.text, { fontWeight: '600' }]}>{m.recall_title}</Text>
      <Text style={s.muted}>
        {strings.item.score} {m.score}/100 · {m.source_name}
        {m.published_at ? ` · ${strings.item.announced} ${m.published_at.slice(0, 10)}` : ''}
      </Text>
      <Text style={s.muted}>
        {strings.item.why}: {m.reason}
      </Text>
      {m.recall_hazard && (
        <Text style={s.text}>
          <Text style={{ fontWeight: '600' }}>{strings.item.hazard}: </Text>
          {m.recall_hazard}
        </Text>
      )}
      {m.recall_remedy && (
        <Text style={s.text}>
          <Text style={{ fontWeight: '600' }}>{strings.item.remedy}: </Text>
          {m.recall_remedy}
        </Text>
      )}
      {m.official_url && (
        <Button
          kind="secondary"
          icon="open-outline"
          title={strings.item.official}
          onPress={() => void Linking.openURL(m.official_url!)}
        />
      )}
      {m.level !== 'not_affected' && vinCheckUrl && vin && (
        <Button
          kind="secondary"
          title={strings.item.checkVin}
          onPress={() => void Linking.openURL(vinCheckUrl.replace('{vin}', encodeURIComponent(vin)))}
        />
      )}
      {needsLot && (
        <View style={{ gap: 8 }}>
          <Text style={s.text}>{strings.item.addLot}</Text>
          <TextInput
            style={s.input}
            placeholder={strings.item.lot}
            value={lot}
            onChangeText={setLot}
            autoCapitalize="characters"
            accessibilityLabel={strings.item.lot}
          />
          <Button
            title={strings.item.saveLot}
            disabled={busy || !lot.trim()}
            onPress={() =>
              void act(() =>
                api('PATCH', `/v1/items/${item.id}`, {
                  values: { [lotField!.key]: lot.trim() },
                  version: item.version,
                }),
              )
            }
          />
        </View>
      )}
      {m.level !== 'not_affected' && m.status === 'new' && (
        <View style={s.row}>
          <Button
            icon="checkmark"
            title={strings.item.mine}
            disabled={busy}
            onPress={() =>
              void act(() => api('POST', `/v1/matches/${m.id}/feedback`, { answer: 'confirmed' }))
            }
          />
          <Button
            kind="secondary"
            icon="close"
            title={strings.item.notMine}
            disabled={busy}
            onPress={() =>
              void act(() => api('POST', `/v1/matches/${m.id}/feedback`, { answer: 'dismissed' }))
            }
          />
        </View>
      )}
    </View>
  );
}

/** One item: its recall matches first (with the score and why), then details and reminders. */
export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { bundle } = useConfig();
  const { data: item, error, loading, reload } = useLoad<ItemDetail>(`/v1/items/${id}`);
  const coupons = useLoad<{ data: Coupon[] }>(`/v1/coupons?item_id=${id}`);
  const [tab, setTab] = useState<string>('details');
  const [summary, setSummary] = useState<ProductReviews['summary'] | null>(null);
  // Back from editing: show the saved details and any new matches.
  useFocusEffect(
    useCallback(() => {
      void reload();
      void coupons.reload();
    }, [reload, coupons.reload]),
  );
  if (!item)
    return (
      <View style={s.screen}>
        {error ? <Text style={s.error}>{error}</Text> : <ActivityIndicator color={colors.accent} />}
      </View>
    );
  const form = bundle ? buildCategoryForm(bundle, item.category_id, { includeInactive: true }) : null;
  const open = item.matches.filter((m) => m.level !== 'not_affected' && m.status !== 'dismissed');
  const checked = item.matches.filter((m) => m.level === 'not_affected');
  const vinUrls = (bundle?.settings['recall.vin_check_url'] ?? {}) as Record<string, string>;
  const vinCheckUrl = vinUrls[item.country ?? 'US'] ?? null;
  // A vehicle's recalls are fetched from NHTSA just after it is saved; say so for a few minutes.
  const vehicle = form?.fields.some((f) => f.attribute.matching_identifier_type === 'VIN');
  const justAdded = item.created_at && Date.now() - new Date(item.created_at).getTime() < 10 * 60_000;
  const iconOf = (categoryId: string) => {
    const c = bundle?.categories.find((x) => x.id === categoryId);
    return c?.icon ?? bundle?.categories.find((x) => x.id === c?.parent_id)?.icon;
  };
  const details: [string, string, string][] = (form?.sections ?? []).flatMap((sec) =>
    sec.fields
      .filter((f) => item.values[f.key] != null && item.values[f.key] !== '')
      .map((f): [string, string, string] => [
        f.key,
        t(f.attribute.label, language, f.key),
        showValue(item.values[f.key]) +
          (f.key === 'expiry_date' && item.expiry_estimated ? ` (${strings.item.estimated})` : ''),
      ]),
  );
  const action = async (a: 'used' | 'discarded' | 'restore') => {
    await api('POST', `/v1/items/${item.id}/actions`, { action: a });
    void reload();
  };
  return (
    <ScrollView
      contentContainerStyle={s.screen}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
    >
      <Stack.Screen options={{ title: productLabel(item.product) }} />
      <View style={[s.card, { flexDirection: 'row', gap: 14, alignItems: 'center' }]}>
        <CategoryIcon icon={iconOf(item.category_id)} size={24} tone={open.length ? 'danger' : 'accent'} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[s.h1, { fontSize: 22 }]}>{productLabel(item.product)}</Text>
          <Text style={s.muted}>{categoryPath(bundle, item.category_id)}</Text>
          {item.product.identifiers.length > 0 && (
            <Text style={[s.muted, { fontSize: 13 }]} selectable>
              {item.product.identifiers.map((i) => `${i.type} ${i.value}`).join(' · ')}
            </Text>
          )}
        </View>
      </View>
      <View style={s.row}>
        {item.status === 'active' && (
          <Button
            kind="secondary"
            icon="create-outline"
            title={strings.item.edit}
            onPress={() =>
              router.push({
                pathname: '/add/[categoryId]',
                params: { categoryId: item.category_id, itemId: item.id },
              })
            }
          />
        )}
        <Button
          kind="danger"
          icon="trash-outline"
          title={strings.item.delete}
          onPress={async () => {
            if (
              await confirm(
                strings.item.deleteConfirm,
                productLabel(item.product),
                strings.item.delete,
                strings.item.cancel,
              )
            ) {
              await api('DELETE', `/v1/items/${item.id}`);
              router.back();
            }
          }}
        />
      </View>
      {open.map((m) => (
        <MatchCard
          key={m.id}
          m={m}
          item={item}
          form={form}
          vinCheckUrl={vinCheckUrl}
          onChange={() => void reload()}
        />
      ))}
      {vehicle && justAdded && item.matches.length === 0 && (
        <Text style={s.note}>{strings.item.checkingVehicle}</Text>
      )}
      {checked.length > 0 && <Text style={s.muted}>{strings.levelHelp.not_affected}</Text>}
      {checked.length > 0 && (
        <Text style={s.muted}>
          {strings.item.notAffected}: {checked.map((m) => m.recall_title).join('; ')}
        </Text>
      )}
      <ItemPhotos itemId={item.id} editable={item.status === 'active'} />
      <Segments
        value={tab}
        onChange={setTab}
        options={[
          { key: 'details', label: strings.productTabs.details },
          {
            key: 'reviews',
            label: strings.productTabs.reviews,
            badge: summary?.count ? `★ ${summary.average?.toFixed(1)}` : undefined,
          },
          {
            key: 'coupons',
            label: strings.productTabs.coupons,
            badge: coupons.data?.data.length ? String(coupons.data.data.length) : undefined,
          },
        ]}
      />
      {/* Every section stays loaded, so the tab badges are right before it is opened. */}
      <View style={{ display: tab === 'reviews' ? 'flex' : 'none' }}>
        <ProductReviewsSection productId={item.product.id} onSummary={setSummary} />
      </View>
      <View style={{ display: tab === 'coupons' ? 'flex' : 'none' }}>
        <CouponList coupons={coupons.data?.data ?? []} empty={strings.coupons.none} />
      </View>
      <View style={{ display: tab === 'details' ? 'flex' : 'none', gap: 12 }}>
        <Text style={s.section}>{strings.item.details}</Text>
        <View style={[s.card, { padding: 0, gap: 0 }]}>
          {details.map(([key, label, value], i) => (
            <View
              key={key}
              style={{
                flexDirection: 'row',
                gap: 12,
                paddingHorizontal: 16,
                paddingVertical: 11,
                borderBottomWidth: i === details.length - 1 ? 0 : 1,
                borderBottomColor: colors.line,
              }}
            >
              <Text style={[s.muted, { flex: 2 }]}>{label}</Text>
              <Text style={[s.text, { flex: 3 }]} selectable>
                {value}
              </Text>
            </View>
          ))}
        </View>
        {item.reminders.length > 0 && (
          <>
            <Text style={s.section}>{strings.item.reminders}</Text>
            <View style={[s.card, { gap: 8 }]}>
              {item.reminders.map((r, i) => (
                <View key={i} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                  <Icon
                    name={r.status === 'sent' ? 'checkmark-circle' : 'time-outline'}
                    size={18}
                    color={colors.accent}
                  />
                  <Text style={[s.text, { flex: 1 }]}>
                    {r.remind_on}
                    <Text style={s.muted}>
                      {' '}
                      · {r.date_type} {r.target_date} · {r.status}
                    </Text>
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}
        <View style={{ gap: 8, marginTop: 12 }}>
          {item.status === 'active' ? (
            <View style={s.row}>
              <Button
                kind="secondary"
                icon="checkmark-circle-outline"
                title={strings.item.markUsed}
                onPress={() => void action('used')}
              />
              <Button
                kind="secondary"
                icon="trash-bin-outline"
                title={strings.item.markDiscarded}
                onPress={() => void action('discarded')}
              />
            </View>
          ) : (
            <Button
              kind="secondary"
              icon="refresh-outline"
              title={strings.item.restore}
              onPress={() => void action('restore')}
            />
          )}
        </View>
      </View>
    </ScrollView>
  );
}

/** A stored value as text: an amount with its unit (price, size) reads "1.25 USD". */
function showValue(v: unknown): string {
  if (v && typeof v === 'object' && 'value' in v) {
    const { value, unit } = v as { value: unknown; unit?: unknown };
    return [value, unit].filter((x) => x != null && x !== '').join(' ');
  }
  return String(v);
}
