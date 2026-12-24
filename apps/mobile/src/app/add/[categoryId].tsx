import {
  buildCategoryForm,
  defaultValues,
  deriveProductText,
  productIdentity,
  t,
  usesBarcode,
  validateValues,
  type FieldError,
} from '@mera/config-engine';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { uploadItemPhotos } from '../../components/ItemPhotos';
import { Toggle } from '../../components/Toggle';
import { Button } from '../../components/Button';
import { DynamicForm } from '../../components/DynamicForm';
import { colors, s } from '../../components/theme';
import { language, strings } from '../../i18n';
import { api, ApiError } from '../../lib/api';
import { pickPhoto } from '../../lib/photo';
import { useConfig } from '../../lib/config';
import type { ItemDetail } from '../../lib/items';

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/i;

interface CatalogHit {
  id: string;
  brand: string | null;
  name: string;
  score?: number;
}

/**
 * The confirm screen every entry mode ends on: the product (catalogue search, or brand, name and
 * barcode), then the category's own fields from configuration. Saving checks recalls at once.
 * With `itemId` it edits that item instead. A category can build the product's name from its fields
 * (cars: make, model, year), set in the console under Categories → product_identity.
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
    /** Edit this item instead of adding one. */
    itemId?: string;
    /** From a receipt: the import and its line, so the receipt shows the line as added. */
    importId?: string;
    line?: string;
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
      else if (f.attribute.data_type === 'decimal_unit' && typeof val === 'object') v[k] = val;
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
  const [filledFrom, setFilledFrom] = useState<string | null>(params.sourceName ?? null);
  const [editing, setEditing] = useState<ItemDetail | null>(null);
  const lastVin = useRef<string | null>(null);
  const [labelNote, setLabelNote] = useState<string | null>(null);
  const [readingLabel, setReadingLabel] = useState(false);
  // Photos of the pack read so far (kept with the item after saving, if the person chooses).
  const [shots, setShots] = useState<string[]>([]);
  const [keepShots, setKeepShots] = useState(true);
  const [guess, setGuess] = useState<{ brand: string | null; name: string } | null>(null);

  // Editing: load the item and fill the form with what it has.
  useEffect(() => {
    if (!params.itemId || !form) return;
    void api<ItemDetail>('GET', `/v1/items/${params.itemId}`).then((it) => {
      setEditing(it);
      const v: Record<string, unknown> = {};
      for (const f of form.fields) if (it.values[f.key] != null) v[f.key] = it.values[f.key];
      setValues(v);
      setPicked({ id: it.product.id, brand: it.product.brand, name: it.product.name });
      setBrand(it.product.brand ?? '');
      setName(it.product.name);
    });
  }, [params.itemId, form]);

  if (!form || (params.itemId && !editing)) return <Text style={s.muted}>…</Text>;
  // How this category asks for the brand and name, or builds them from fields (console setting).
  const identity = bundle ? productIdentity(bundle, form.category.id) : { brand: {}, name: {} };
  const derived = !!(identity.brand.derive || identity.name.derive);
  const derivedLabel = derived
    ? [
        identity.brand.derive ? deriveProductText(form, identity.brand.derive, values, language) : null,
        identity.name.derive ? deriveProductText(form, identity.name.derive, values, language) : null,
      ]
        .filter(Boolean)
        .join(' ')
    : '';
  const derivedFrom = [identity.brand.derive, identity.name.derive]
    .flatMap((tpl) => [...(tpl ?? '').matchAll(/\{([a-z0-9_]+)\}/g)].map((m) => m[1]!))
    .map((k) => form.fields.find((f) => f.key === k))
    .filter((f): f is NonNullable<typeof f> => !!f)
    .map((f) => t(f.attribute.label, language, f.key));
  const brandLabel = t(identity.brand.placeholder ?? identity.brand.label, language, strings.product.brand);
  const nameLabel = t(identity.name.placeholder ?? identity.name.label, language, strings.product.name);

  // A VIN typed in full is decoded at once (free): make, model and year fill the empty fields.
  const decodeVin = async (vin: string, current: Record<string, unknown>) => {
    if (lastVin.current === vin) return;
    lastVin.current = vin;
    try {
      const r = await api<{
        suggestion?: { provider_name: string; values?: Record<string, unknown> } | null;
      }>('GET', `/v1/catalog/lookup?code=${encodeURIComponent(vin)}`);
      const found = r.suggestion?.values ?? {};
      const next = { ...current };
      let filled = false;
      for (const [k, v] of Object.entries(found)) {
        const f = form.fields.find((x) => x.key === k);
        const empty = next[k] === undefined || next[k] === null || next[k] === '';
        if (f && empty && v != null && v !== '') {
          next[k] = f.attribute.data_type === 'number' ? Number(v) : v;
          filled = true;
        }
      }
      if (filled) {
        setValues(next);
        setFilledFrom(r.suggestion!.provider_name);
      }
    } catch {
      // Decoding is a help: the person can type make, model and year.
    }
  };
  // Each photo of the pack (front, back, the side with the codes) fills the fields still empty:
  // barcode and product, lot, dates, serial, model, VIN. Then it says what is still missing.
  const readLabel = async (source: 'camera' | 'library') => {
    let image: string | null;
    try {
      image = await pickPhoto(source, { crop: false });
    } catch {
      return setLabelNote(strings.photo.denied);
    }
    if (!image) return;
    setReadingLabel(true);
    setLabelNote(null);
    try {
      const r = await api<{
        values: Record<string, unknown>;
        barcode: string | null;
        product: (CatalogHit & { category_id: string }) | null;
        suggestion: { provider_name: string; brand: string | null; name: string; size: string | null } | null;
        guess: { brand: string | null; name: string } | null;
      }>('POST', '/v1/imports/label', { image, category_id: params.categoryId });
      setShots((prev) => [...prev, image]);
      const next = { ...values };
      const found: string[] = [];
      for (const [k, v] of Object.entries(r.values)) {
        const f = form.fields.find((x) => x.key === k);
        const empty = next[k] === undefined || next[k] === null || next[k] === '';
        if (!f || !empty || v === null || v === '') continue;
        if (f.attribute.data_type === 'number') next[k] = Number(v);
        else if (f.picklist) {
          const keys = f.picklist.values.map((o) => o.key);
          if (!keys.includes(String(v))) continue;
          next[k] = String(v);
        } else next[k] = typeof v === 'object' ? v : String(v);
        found.push(
          `${t(f.attribute.label, language, f.key)} ${typeof v === 'object' ? '' : String(v)}`.trim(),
        );
      }
      if (r.barcode && barcode && !derived && !editing && !upc.trim()) {
        setUpc(r.barcode);
        found.push(`${strings.photo.barcode} ${r.barcode}`);
      }
      // The product: MERA's, else an outside database's, else a guess from the biggest print.
      const noProduct = !derived && !editing && !picked && !name.trim();
      if (noProduct && r.product && r.product.category_id === params.categoryId) {
        setPicked(r.product);
        found.push([r.product.brand, r.product.name].filter(Boolean).join(' '));
      } else if (noProduct && r.suggestion) {
        setBrand(r.suggestion.brand ?? '');
        setName([r.suggestion.name, r.suggestion.size].filter(Boolean).join(' '));
        setFilledFrom(r.suggestion.provider_name);
        found.push([r.suggestion.brand, r.suggestion.name].filter(Boolean).join(' '));
      } else if (noProduct && r.guess) setGuess(r.guess);
      setValues(next);
      if (checked) setErrors(validateValues(form, next, { language, today }).errors);
      const guessed = noProduct && !r.product && !r.suggestion && !!r.guess;
      setLabelNote(
        found.length
          ? strings.pack.found.replace('{fields}', found.join(', '))
          : guessed
            ? null
            : strings.pack.nothing,
      );
    } catch (e) {
      setLabelNote(e instanceof Error ? e.message : String(e));
    } finally {
      setReadingLabel(false);
    }
  };

  // What MERA can match on, from the fields' matching types in configuration.
  const filled = (f: { key: string }) => {
    const v = values[f.key];
    return v !== undefined && v !== null && String(v).trim() !== '';
  };
  const typeOf = (f: { attribute: { matching_identifier_type?: string | null } }) =>
    f.attribute.matching_identifier_type ?? '';
  const barcode = bundle ? usesBarcode(bundle, form.category.id) : true;
  const labelFields = form.fields.filter((f) => LABEL_TYPES.includes(typeOf(f)));
  const idFields = form.fields.filter((f) => ID_TYPES.includes(typeOf(f)));
  const batchFields = form.fields.filter((f) => BATCH_TYPES.includes(typeOf(f)));
  // What the photos should find for this category: the product, its barcode, then the fields a
  // label can fill (required ones first).
  const checklist: { key: string; label: string; value: string | null }[] = [
    ...(!derived && !editing
      ? [
          {
            key: '_product',
            label: strings.pack.product,
            value: picked ? [picked.brand, picked.name].filter(Boolean).join(' ') : name.trim() || null,
          },
        ]
      : []),
    ...(barcode && !editing && !derived
      ? [{ key: '_barcode', label: strings.product.barcode, value: upc.trim() || null }]
      : []),
    ...[...labelFields]
      .sort((a, b) => Number(b.required) - Number(a.required))
      .map((f) => ({
        key: f.key,
        label: t(f.attribute.label, language, f.key),
        value: filled(f) ? String(values[f.key]) : null,
      })),
  ];
  const missing = checklist.filter((c) => !c.value);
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
    if (!derived && !picked && !name.trim()) return setError(strings.product.nameRequired);
    if (v.errors.length) {
      // Say what is missing next to the Save button, where the user is looking.
      const labels = v.errors.map((e) => {
        const f = form.fields.find((x) => x.key === e.field);
        return f ? t(f.attribute.label, language, f.key) : e.field;
      });
      return setError(`${strings.form.fixFields}: ${[...new Set(labels)].join(', ')}`);
    }
    // Before a new product without a barcode joins the catalogue, offer the one MERA may already have.
    if (!derived && !editing && !picked && !upc.trim() && !newConfirmed) {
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
    if (editing) {
      try {
        // Send what changed; a field emptied is sent as null so it is cleared.
        const changed: Record<string, unknown> = {};
        for (const f of form.fields) {
          const before = editing.values[f.key] ?? null;
          const now = values[f.key] === '' || values[f.key] === undefined ? null : values[f.key];
          if (JSON.stringify(before) !== JSON.stringify(now)) changed[f.key] = now;
        }
        const productChanged = !derived && !picked;
        await api('PATCH', `/v1/items/${editing.id}`, {
          values: changed,
          version: editing.version,
          ...(productChanged && { product: { brand: brand.trim() || null, name: name.trim() } }),
        });
        if (keepShots && shots.length && (await uploadItemPhotos(editing.id, shots)))
          Alert.alert(strings.pack.keepFailed);
        router.back();
      } catch (e) {
        if (e instanceof ApiError && e.code === 'validation_failed') {
          const d = e.details as { errors?: FieldError[] } | undefined;
          if (d?.errors) setErrors(d.errors);
        }
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      const res = await api<{ item: { id: string }; matches: { level: string }[] }>('POST', '/v1/items', {
        category_id: params.categoryId,
        entry_mode:
          params.from === 'recall'
            ? 'recall_page'
            : params.from === 'receipt'
              ? 'receipt'
              : params.from === 'email'
                ? 'email'
                : params.from === 'scan'
                  ? 'barcode'
                  : picked
                    ? 'search'
                    : 'manual',
        product: derived
          ? {}
          : picked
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
        ...(params.importId &&
          params.line !== undefined && {
            import_line: { job_id: params.importId, line: Number(params.line) },
          }),
      });
      const alerting = res.matches.some((m) => m.level !== 'not_affected');
      if (keepShots && shots.length && (await uploadItemPhotos(res.item.id, shots)))
        Alert.alert(strings.pack.keepFailed);
      // From a receipt: back to its list, where this line is now ticked.
      if (params.from === 'receipt' || params.from === 'email') router.back();
      else router.replace(`/item/${res.item.id}`);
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
      <Stack.Screen
        options={{
          title: editing ? strings.item.edit : t(form.category.name, language, form.category.key),
        }}
      />
      <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
        {labelFields.length + (barcode ? 1 : 0) > 0 && (
          <View style={s.card}>
            <Text style={[s.text, { fontWeight: '600' }]}>{strings.pack.title}</Text>
            <Text style={s.muted}>{shots.length ? strings.pack.another : strings.pack.help}</Text>
            {checklist.map((c) => (
              <Text key={c.key} style={c.value ? s.ok : s.muted}>
                {c.value ? '✓' : '○'} {c.label}
                {c.value ? `: ${c.value}` : ''}
              </Text>
            ))}
            <View style={s.row}>
              <Button
                kind={shots.length ? 'secondary' : 'primary'}
                title={strings.photo.camera}
                disabled={readingLabel}
                onPress={() => void readLabel('camera')}
              />
              <Button
                kind="secondary"
                title={strings.photo.library}
                disabled={readingLabel}
                onPress={() => void readLabel('library')}
              />
            </View>
            {readingLabel && (
              <View style={s.row}>
                <ActivityIndicator />
                <Text style={s.text}>{strings.photo.reading}</Text>
              </View>
            )}
            {labelNote && <Text style={s.note}>{labelNote}</Text>}
            {shots.length > 0 && !readingLabel && (
              <Text style={s.text}>
                {missing.length
                  ? strings.pack.missing.replace('{fields}', missing.map((c) => c.label).join(', '))
                  : strings.pack.allFound}
              </Text>
            )}
            {guess && !picked && !name.trim() && (
              <View style={{ gap: 6 }}>
                <Text style={s.text}>
                  {strings.pack.guess.replace(
                    '{name}',
                    [guess.brand, guess.name].filter(Boolean).join(' · '),
                  )}
                </Text>
                <Button
                  kind="secondary"
                  title={strings.pack.useGuess}
                  onPress={() => {
                    setBrand(guess.brand ?? '');
                    setName(guess.name);
                    setGuess(null);
                  }}
                />
              </View>
            )}
            {shots.length > 0 && (
              <Toggle
                label={`${strings.pack.keep} · ${strings.pack.photos.replace('{n}', String(shots.length))}`}
                value={keepShots}
                onChange={setKeepShots}
              />
            )}
          </View>
        )}
        <Text style={s.h2}>{strings.product.section}</Text>
        {filledFrom && <Text style={s.note}>{strings.scan.filledFrom.replace('{source}', filledFrom)}</Text>}
        {derived ? (
          <View style={s.card}>
            <Text style={s.text}>{derivedLabel || '—'}</Text>
            <Text style={s.muted}>
              {strings.product.derivedFrom.replace('{fields}', derivedFrom.join(', '))}
            </Text>
          </View>
        ) : picked ? (
          <View style={s.card}>
            <Text style={s.text}>{[picked.brand, picked.name].filter(Boolean).join(' ')}</Text>
            <Text style={s.muted}>{editing ? strings.product.current : strings.product.fromCatalogue}</Text>
            <Button kind="secondary" title={strings.product.change} onPress={() => setPicked(null)} />
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            <TextInput
              style={s.input}
              placeholder={brandLabel}
              value={brand}
              onChangeText={setBrand}
              accessibilityLabel={t(identity.brand.label, language, strings.product.brand)}
            />
            <TextInput
              style={s.input}
              placeholder={nameLabel}
              value={name}
              accessibilityLabel={t(identity.name.label, language, strings.product.name)}
              onChangeText={(v) => {
                setName(v);
                if (!editing) void search(`${brand} ${v}`);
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
        {barcode && !editing && (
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
            const f = form.fields.find((x) => x.key === k);
            if (
              f?.attribute.matching_identifier_type === 'VIN' &&
              typeof v === 'string' &&
              VIN_RE.test(v.trim())
            )
              void decodeVin(v.trim().toUpperCase(), next);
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
        {!similar && (
          <Button
            title={editing ? strings.form.saveChanges : strings.form.save}
            onPress={() => void save()}
            disabled={busy}
          />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Matching types that identify the product itself, and those that narrow it to a batch. */
const ID_TYPES = ['MODEL', 'VIN', 'NDC', 'MODEL_YEAR'];
const BATCH_TYPES = ['LOT', 'EXPIRY', 'BEST_BEFORE', 'MANUFACTURED', 'SERIAL'];
/** Matching types a label photo can fill. */
const LABEL_TYPES = [...BATCH_TYPES, 'MODEL', 'NDC', 'VIN'];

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
