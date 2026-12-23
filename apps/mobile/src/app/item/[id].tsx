import { buildCategoryForm, t } from '@mera/config-engine';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { LevelBadge } from '../../components/Bell';
import { Button } from '../../components/Button';
import { s } from '../../components/theme';
import { language, strings } from '../../i18n';
import { api } from '../../lib/api';
import { categoryPath } from '../../lib/categories';
import { useConfig } from '../../lib/config';
import { productLabel, useLoad, type ItemDetail, type Match } from '../../lib/items';

function MatchCard({ m, item, onChange }: { m: Match; item: ItemDetail; onChange(): void }) {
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
  const needsLot = m.level === 'likely' && !m.matched_fields.includes('lot');
  return (
    <View style={s.card}>
      <LevelBadge level={m.level} />
      {strings.levelHelp[m.level] && <Text style={s.text}>{strings.levelHelp[m.level]}</Text>}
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
          title={strings.item.official}
          onPress={() => void Linking.openURL(m.official_url!)}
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
                  values: { lot_number: lot.trim() },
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
            title={strings.item.mine}
            disabled={busy}
            onPress={() =>
              void act(() => api('POST', `/v1/matches/${m.id}/feedback`, { answer: 'confirmed' }))
            }
          />
          <Button
            kind="secondary"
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
  if (!item) return <Text style={[s.screen, error ? s.error : s.muted]}>{error ?? '…'}</Text>;
  const form = bundle ? buildCategoryForm(bundle, item.category_id, { includeInactive: true }) : null;
  const open = item.matches.filter((m) => m.level !== 'not_affected' && m.status !== 'dismissed');
  const checked = item.matches.filter((m) => m.level === 'not_affected');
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
      <Text style={s.h1}>{productLabel(item.product)}</Text>
      <Text style={s.muted}>{categoryPath(bundle, item.category_id)}</Text>
      {item.product.identifiers.length > 0 && (
        <Text style={s.muted}>{item.product.identifiers.map((i) => `${i.type} ${i.value}`).join(' · ')}</Text>
      )}
      {open.map((m) => (
        <MatchCard key={m.id} m={m} item={item} onChange={() => void reload()} />
      ))}
      {checked.length > 0 && <Text style={s.muted}>{strings.levelHelp.not_affected}</Text>}
      {checked.length > 0 && (
        <Text style={s.muted}>
          {strings.item.notAffected}: {checked.map((m) => m.recall_title).join('; ')}
        </Text>
      )}
      <Text style={s.h2}>{strings.item.details}</Text>
      <View style={s.card}>
        {form?.sections.flatMap((sec) =>
          sec.fields
            .filter((f) => item.values[f.key] != null && item.values[f.key] !== '')
            .map((f) => (
              <Text key={f.key} style={s.text}>
                <Text style={s.muted}>{t(f.attribute.label, language, f.key)}: </Text>
                {String(item.values[f.key])}
                {f.key === 'expiry_date' && item.expiry_estimated ? ` (${strings.item.estimated})` : ''}
              </Text>
            )),
        )}
      </View>
      {item.reminders.length > 0 && (
        <>
          <Text style={s.h2}>{strings.item.reminders}</Text>
          {item.reminders.map((r, i) => (
            <Text key={i} style={s.muted}>
              {r.remind_on} · {r.date_type} {r.target_date} · {r.status}
            </Text>
          ))}
        </>
      )}
      <View style={{ gap: 8, marginTop: 12 }}>
        {item.status === 'active' ? (
          <View style={s.row}>
            <Button kind="secondary" title={strings.item.markUsed} onPress={() => void action('used')} />
            <Button
              kind="secondary"
              title={strings.item.markDiscarded}
              onPress={() => void action('discarded')}
            />
          </View>
        ) : (
          <Button kind="secondary" title={strings.item.restore} onPress={() => void action('restore')} />
        )}
        <Button
          kind="secondary"
          title={strings.item.delete}
          onPress={() =>
            Alert.alert(strings.item.deleteConfirm, productLabel(item.product), [
              { text: strings.item.cancel, style: 'cancel' },
              {
                text: strings.item.delete,
                style: 'destructive',
                onPress: async () => {
                  await api('DELETE', `/v1/items/${item.id}`);
                  router.back();
                },
              },
            ])
          }
        />
      </View>
    </ScrollView>
  );
}
