import { t } from '@mera/config-engine';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Button } from '../../components/Button';
import { colors, s } from '../../components/theme';
import { language, strings } from '../../i18n';
import { api, ApiError } from '../../lib/api';
import { useConfig } from '../../lib/config';

interface RecallProduct {
  brand: string | null;
  product_name: string | null;
  identifiers: { type: string; value: string; normalized_value: string }[];
}

/**
 * "Add from a recall page". Record first, show second: this screen only asks which product the
 * user has. What the recall means for it (hazard, advice, match score) is shown on the item's own
 * page, once the product is in My items.
 */
export default function AddFromRecall() {
  const { bundle } = useConfig();
  const [query, setQuery] = useState('');
  const [products, setProducts] = useState<RecallProduct[] | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [product, setProduct] = useState<RecallProduct | null>(null);
  const [error, setError] = useState<string | null>(null);
  const active = (bundle?.categories ?? []).filter((c) => c.is_active);
  // Each main category followed by its own sub-categories, as on the "Add an item" screen.
  const cats = active
    .filter((c) => !c.parent_id)
    .flatMap((root) => [root, ...active.filter((c) => c.parent_id === root.id)]);

  const go = (categoryId: string) => {
    const p = product;
    const barcode = p?.identifiers.find((i) => ['UPC', 'EAN', 'GTIN'].includes(i.type));
    const q = new URLSearchParams({
      from: 'recall',
      ...(p?.product_name && { name: p.product_name }),
      ...(p?.brand && { brand: p.brand }),
      ...(barcode && { upc: barcode.value }),
    });
    router.replace(`/add/${categoryId}?${q.toString()}`);
  };

  return (
    <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
      <Text style={s.muted}>{strings.recallLink.help}</Text>
      <TextInput
        style={s.input}
        placeholder={strings.recallLink.placeholder}
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={strings.recallLink.placeholder}
      />
      <Button
        title={strings.recallLink.find}
        disabled={query.trim().length < 3}
        onPress={async () => {
          setError(null);
          setProducts(null);
          setUnknown(false);
          setProduct(null);
          try {
            const r = await api<{ products: RecallProduct[] }>(
              'GET',
              `/v1/recalls/lookup?url=${encodeURIComponent(query.trim())}`,
            );
            if (r.products.length === 1) setProduct(r.products[0]!);
            else setProducts(r.products);
          } catch (e) {
            if (e instanceof ApiError && e.status === 404) setUnknown(true);
            else setError(e instanceof Error ? e.message : String(e));
          }
        }}
      />
      {error && <Text style={s.error}>{error}</Text>}
      {unknown && (
        <View style={s.card}>
          <Text style={s.text}>{strings.recallLink.notKnown}</Text>
          <Button
            title={strings.recallLink.addAnyway}
            onPress={() => setProduct({ brand: null, product_name: null, identifiers: [] })}
          />
        </View>
      )}
      {products && !product && (
        <View style={s.card}>
          <Text style={s.h2}>{strings.recallLink.products}</Text>
          {products.map((p, i) => (
            <Pressable
              key={i}
              accessibilityRole="button"
              onPress={() => setProduct(p)}
              style={{ paddingVertical: 10 }}
            >
              <Text style={{ color: colors.accent, fontSize: 16 }}>
                {[p.brand, p.product_name].filter(Boolean).join(' ')}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {product && (
        <View style={s.card}>
          {(product.brand || product.product_name) && (
            <Text style={s.text}>{[product.brand, product.product_name].filter(Boolean).join(' ')}</Text>
          )}
          <Text style={s.h2}>{strings.recallLink.category}</Text>
          {cats.map((c) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              onPress={() => go(c.id)}
              style={{ paddingVertical: 8, paddingLeft: c.parent_id ? 12 : 0 }}
            >
              <Text style={{ color: colors.accent, fontSize: 16 }}>{t(c.name, language, c.key)}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </ScrollView>
  );
}
