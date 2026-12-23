import {
  buildCategoryForm,
  defaultValues,
  t,
  usesBarcode,
  validateValues,
  type FieldError,
} from '@mera/config-engine';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { InfoLabel } from '../../components/InfoLabel';
import { Button } from '../../components/Button';
import { DynamicForm } from '../../components/DynamicForm';
import { colors, s } from '../../components/theme';
import { language, strings } from '../../i18n';
import { api, ApiError } from '../../lib/api';
import { useConfig } from '../../lib/config';

interface CatalogHit {
  id: string;
  brand: string | null;
  name: string;
  score?: number;
}

/**
 * The confirm screen every entry mode ends on: the product (catalogue search, or brand, name and
 * barcode), then the category's own fields from configuration. Saving checks recalls at once.
 */
export default function AddItem() {
  const params = useLocalSearchParams<{
    categoryId: string;
    brand?: string;
    name?: string;
    upc?: string;
    from?: string;
    productId?: string;
    lot?: string;
    expiry?: string;
    bestBefore?: string;
    serial?: string;
    manufactured?: string;
    ndc?: string;
    /** JSON of form values to fill in (from a scan or an outside database). */
    values?: string;
    source?: string;
    sourceName?: string;
  }>();
  const { bundle } = useConfig();
  const form = useMemo(
    () => (bundle && params.categoryId ? buildCategoryForm(bundle, params.categoryId) : null),
    [bundle, params.categoryId],
  );
  // Values read from a scanned code fill the fields this category has.
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    if (!form) return {};
    const v = defaultValues(form);
    const has = (k: string) => form.fields.some((f) => f.key === k);
    const scanned: Record<string, string | undefined> = {
      lot_number: params.lot,
      expiry_date: params.expiry,
      best_before_date: params.bestBefore,
      serial_number: params.serial,
      manufacture_date: params.manufactured,
      ndc: params.ndc,
    };
    for (const [k, val] of Object.entries(scanned)) if (val && has(k)) v[k] = val;
    let given: Record<string, unknown> = {};
    try {
      given = params.values ? (JSON.parse(params.values) as Record<string, unknown>) : {};
    } catch {
      given = {};
    }
    for (const [k, val] of Object.entries(given)) {
      const f = form.fields.find((x) => x.key === k);
      if (!f || val === null || val === '') continue;
      if (f.attribute.data_type === 'number') v[k] = Number(val);
      else if (f.picklist) {
        const keys = f.picklist.values.map((o) => o.key);
        if (keys.includes(String(val))) v[k] = String(val);
        else if (keys.includes('other')) v[k] = 'other';
      } else v[k] = String(val);
    }
    return v;
  });
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [checked, setChecked] = useState(false);
  const [brand, setBrand] = useState(params.brand ?? '');
  const [name, setName] = useState(params.name ?? '');
  const [upc, setUpc] = useState(params.upc ?? '');
  const [picked, setPicked] = useState<CatalogHit | null>(
    params.productId ? { id: params.productId, brand: params.brand ?? null, name: params.name ?? '' } : null,
  );
  const [hits, setHits] = useState<CatalogHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [similar, setSimilar] = useState<CatalogHit | null>(null);
  const [newConfirmed, setNewConfirmed] = useState(false);

  if (!form) return <Text style={s.muted}>…</Text>;
  // What MERA can match on, from the fields' matching types in configuration.
  const filled = (f: { key: string }) => {
    const v = values[f.key];
    return v !== undefined && v !== null && String(v).trim() !== '';
  };
  const typeOf = (f: { attribute: { matching_identifier_type?: string | null } }) =>
    f.attribute.matching_identifier_type ?? '';
  const barcode = bundle ? usesBarcode(bundle, form.category.id) : true;
  const idFields = form.fields.filter((f) => ID_TYPES.includes(typeOf(f)));
  const batchFields = form.fields.filter((f) => BATCH_TYPES.includes(typeOf(f)));
  const hasId = upc.trim() !== '' || idFields.some(filled);
  const hasBatch = batchFields.some(filled);
  const windowDays = recallWindowDays(form.category.key, bundle?.settings['notify.recall_max_age_days']);
  const windowNote =
    windowDays == null
      ? null
      : strings.precision.recallWindow.replace(
          '{years}',
          Math.round(windowDays / 365) <= 1
            ? strings.precision.oneYear
            : strings.precision.years.replace('{n}', String(Math.round(windowDays / 365))),
        );
  // Without a barcode box (cars), name the category's own identifying fields instead.
  const idLabels = idFields
    .map((f) => t(f.attribute.label, language, f.key))
    .join(` ${strings.precision.or} `);
  const precisionNote = !hasId
    ? barcode || !idLabels
      ? strings.precision.noIdentifier
      : strings.precision.noIdentifierFields.replace('{fields}', idLabels)
    : batchFields.length > 0 && !hasBatch
      ? strings.precision.noBatch
      : null;
  const today = new Date().toISOString().slice(0, 10);

  const search = async (q: string) => {
    if (q.trim().length < 3) return setHits([]);
    try {
      const r = await api<{ data: CatalogHit[] }>(
        'GET',
        `/v1/catalog/search?q=${encodeURIComponent(q)}&category_id=${params.categoryId}`,
      );
      setHits(r.data.slice(0, 5));
    } catch {
      setHits([]);
    }
  };

  const save = async () => {
    setChecked(true);
    const v = validateValues(form, values, { language, today });
    setErrors(v.errors);
    if (!picked && !name.trim()) return setError(strings.product.nameRequired);
    if (v.errors.length) {
      // Say what is missing next to the Save button, where the user is looking.
      const labels = v.errors.map((e) => {
        const f = form.fields.find((x) => x.key === e.field);
        return f ? t(f.attribute.label, language, f.key) : e.field;
      });
      return setError(`${strings.form.fixFields}: ${[...new Set(labels)].join(', ')}`);
    }
    // Before a new product without a barcode joins the catalogue, offer the one MERA may already have.
    if (!picked && !upc.trim() && !newConfirmed) {
      try {
        const q = [brand, name].filter((x) => x.trim()).join(' ');
        const r = await api<{ data: CatalogHit[] }>(
          'GET',
          `/v1/catalog/search?q=${encodeURIComponent(q)}&category_id=${params.categoryId}&purpose=confirm`,
        );
        if (r.data[0]) return setSimilar(r.data[0]);
      } catch {
        // Search is a help, not a gate: save anyway.
      }
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ item: { id: string }; matches: { level: string }[] }>('POST', '/v1/items', {
        category_id: params.categoryId,
        entry_mode:
          params.from === 'recall'
            ? 'recall_page'
            : params.from === 'scan'
              ? 'barcode'
              : picked
                ? 'search'
                : 'manual',
        product: picked
          ? { catalog_product_id: picked.id, identifiers: upc ? [{ type: 'UPC', value: upc }] : undefined }
          : {
              brand: brand.trim() || null,
              name: name.trim(),
              ...(params.source && { source: params.source }),
              identifiers: upc.trim()
                ? [{ type: upc.replace(/\D/g, '').length === 13 ? 'EAN' : 'UPC', value: upc.trim() }]
                : [],
            },
        values,
      });
      const alerting = res.matches.some((m) => m.level !== 'not_affected');
      router.replace(`/item/${res.item.id}`);
      if (alerting) Alert.alert(strings.item.saved, strings.item.matchesNow);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'validation_failed') {
        const d = e.details as { errors?: FieldError[] } | undefined;
        if (d?.errors) setErrors(d.errors);
      }
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: t(form.category.name, language, form.category.key) }} />
      <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
        <Text style={s.h2}>{strings.product.section}</Text>
        {picked ? (
          <View style={s.card}>
            <Text style={s.text}>{[picked.brand, picked.name].filter(Boolean).join(' ')}</Text>
            <Text style={s.muted}>{strings.product.fromCatalogue}</Text>
            <Button kind="secondary" title={strings.product.change} onPress={() => setPicked(null)} />
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            {params.sourceName && (
              <Text style={s.note}>{strings.scan.filledFrom.replace('{source}', params.sourceName)}</Text>
            )}
            <TextInput
              style={s.input}
              placeholder={strings.product.brand}
              value={brand}
              onChangeText={setBrand}
              accessibilityLabel={strings.product.brand}
            />
            <TextInput
              style={s.input}
              placeholder={strings.product.name}
              value={name}
              accessibilityLabel={strings.product.name}
              onChangeText={(v) => {
                setName(v);
                void search(`${brand} ${v}`);
              }}
            />
            {hits.map((h) => (
              <Pressable
                key={h.id}
                accessibilityRole="button"
                onPress={() => (setPicked(h), setHits([]))}
                style={{ paddingVertical: 8 }}
              >
                <Text style={{ color: colors.accent, fontSize: 16 }}>
                  {strings.product.pick}: {[h.brand, h.name].filter(Boolean).join(' ')}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
        {barcode && (
          <>
            <InfoLabel label={strings.product.barcodeLabel} guide={strings.product.barcodeGuide} />
            <TextInput
              style={s.input}
              placeholder={strings.product.barcode}
              value={upc}
              onChangeText={setUpc}
              keyboardType="number-pad"
              accessibilityLabel={strings.product.barcode}
            />
            {params.from === 'scan' && upc !== '' && <Text style={s.muted}>{strings.scan.checkNumber}</Text>}
          </>
        )}
        {precisionNote && (
          <View style={s.note} accessibilityRole="alert">
            <Text style={s.text}>{precisionNote}</Text>
          </View>
        )}
        {windowNote && <Text style={s.muted}>{windowNote}</Text>}
        <Text style={s.h2}>{strings.product.yours}</Text>
        <Text style={s.muted}>{strings.product.yoursHelp}</Text>
        <DynamicForm
          form={form}
          values={values}
          errors={errors}
          onChange={(k, v) => {
            const next = { ...values, [k]: v };
            setValues(next);
            if (checked) setErrors(validateValues(form, next, { language, today }).errors);
          }}
        />
        {error && <Text style={s.error}>{error}</Text>}
        {similar && (
          <View style={s.note}>
            <Text style={s.text}>
              {strings.product.sameAs.replace(
                '{name}',
                [similar.brand, similar.name].filter(Boolean).join(' '),
              )}
            </Text>
            <Button
              title={strings.product.useThis}
              onPress={() => {
                setPicked(similar);
                setSimilar(null);
              }}
            />
            <Button
              kind="secondary"
              title={strings.product.different}
              onPress={() => {
                setNewConfirmed(true);
                setSimilar(null);
              }}
            />
          </View>
        )}
        {!similar && <Button title={strings.form.save} onPress={() => void save()} disabled={busy} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Matching types that identify the product itself, and those that narrow it to a batch. */
const ID_TYPES = ['MODEL', 'VIN', 'NDC', 'MODEL_YEAR'];
const BATCH_TYPES = ['LOT', 'EXPIRY', 'BEST_BEFORE', 'MANUFACTURED', 'SERIAL'];

/** Days of recalls this category is checked against (most specific setting wins), or null for no limit. */
function recallWindowDays(categoryKey: string, setting: unknown): number | null {
  const limits = (setting ?? {}) as Record<string, number | null>;
  const parts = categoryKey.split('.');
  for (let n = parts.length; n > 0; n--) {
    const v = limits[parts.slice(0, n).join('.')];
    if (v !== undefined) return v;
  }
  return limits.default ?? null;
}
