import { t } from '@mera/config-engine';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Button } from '../../components/Button';
import { colors, s } from '../../components/theme';
import { language, strings } from '../../i18n';
import { api } from '../../lib/api';
import { useConfig } from '../../lib/config';

interface RecallProduct {
  brand: string | null;
  product_name: string | null;
  identifiers: { type: string; value: string; normalized_value: string }[];
}
interface Recall {
  id: string;
  title: string;
  source_name: string;
  products: RecallProduct[];
}

/** "Add from a recall page": paste the notice's link, pick the product, confirm the details. */
export default function AddFromRecall() {
  const { bundle } = useConfig();
  const [url, setUrl] = useState('');
  const [recall, setRecall] = useState<Recall | null>(null);
  const [product, setProduct] = useState<RecallProduct | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cats = (bundle?.categories ?? []).filter((c) => c.is_active);

  const go = (p: RecallProduct, categoryId: string) => {
    const barcode = p.identifiers.find((i) => ['UPC', 'EAN', 'GTIN'].includes(i.type));
    const q = new URLSearchParams({
      from: 'recall',
      name: p.product_name ?? '',
      ...(p.brand && { brand: p.brand }),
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
        value={url}
        onChangeText={setUrl}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />
      <Button
        title={strings.recallLink.find}
        disabled={url.trim().length < 5}
        onPress={async () => {
          setError(null);
          setRecall(null);
          try {
            setRecall(await api<Recall>('GET', `/v1/recalls/lookup?url=${encodeURIComponent(url.trim())}`));
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
          }
        }}
      />
      {error && <Text style={s.error}>{error}</Text>}
      {recall && (
        <View style={s.card}>
          <Text style={s.text}>{recall.title}</Text>
          <Text style={s.muted}>{recall.source_name}</Text>
          <Text style={s.h2}>{strings.recallLink.products}</Text>
          {recall.products.map((p, i) => (
            <Pressable
              key={i}
              accessibilityRole="button"
              onPress={() => setProduct(p)}
              style={{ paddingVertical: 10 }}
            >
              <Text style={{ color: colors.accent, fontSize: 16 }}>
                {[p.brand, p.product_name].filter(Boolean).join(' ')}
              </Text>
              <Text style={s.muted}>{p.identifiers.map((x) => `${x.type} ${x.value}`).join(', ')}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {product && (
        <View style={s.card}>
          <Text style={s.h2}>{strings.recallLink.category}</Text>
          {cats.map((c) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              onPress={() => go(product, c.id)}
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
