import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { Button } from '../../components/Button';
import { CategoryList } from '../../components/CategoryList';
import { s } from '../../components/theme';
import { Toggle } from '../../components/Toggle';
import { strings } from '../../i18n';
import { api } from '../../lib/api';
import { useConfig } from '../../lib/config';
import { pickPhoto } from '../../lib/photo';

interface ReceiptLine {
  n: number;
  name: string;
  quantity: number;
  price: number | null;
  product: { id: string; brand: string | null; name: string; category_id: string } | null;
  values: Record<string, unknown>;
  item_id: string | null;
}
interface ReceiptImport {
  id: string;
  store: string | null;
  date: string | null;
  total: number | null;
  currency: string;
  lines: ReceiptLine[];
  confidence?: number | null;
  media_id?: string | null;
  kind?: 'receipt' | 'email';
  order_number?: string | null;
}

/**
 * Add from a receipt photo: MERA reads the receipt on its server and lists the products on it. If
 * the person chooses, the photo is kept with each product they add (only they see it). Each line opens the usual add form with the store, date, price and quantity
 * filled in; added lines are ticked when the person comes back here.
 */
export default function Receipt() {
  const params = useLocalSearchParams<{ id?: string }>();
  const [receipt, setReceipt] = useState<ReceiptImport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<number | null>(null);
  const { bundle } = useConfig();
  const keepDefault = (bundle?.settings.media as { keep_receipt_default?: boolean } | undefined)
    ?.keep_receipt_default;
  const [keep, setKeep] = useState<boolean | null>(null);
  const keepPhoto = keep ?? keepDefault ?? true;

  // Coming back from the add form: reload to tick the line just added.
  useFocusEffect(
    useCallback(() => {
      if (params.id)
        void api<ReceiptImport>('GET', `/v1/imports/${params.id}`).then(
          (r) => setReceipt((prev) => ({ ...r, confidence: prev?.confidence })),
          () => undefined,
        );
    }, [params.id]),
  );

  const read = async (source: 'camera' | 'library') => {
    setError(null);
    let image: string | null;
    try {
      image = await pickPhoto(source, { crop: false });
    } catch {
      return setError(strings.photo.denied);
    }
    if (!image) return;
    setBusy(true);
    try {
      const r = await api<ReceiptImport>('POST', '/v1/imports/receipt', { image, keep_photo: keepPhoto });
      setReceipt(r);
      router.setParams({ id: r.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const open = (line: ReceiptLine, categoryId: string) => {
    const p = line.product && line.product.category_id === categoryId ? line.product : null;
    const q = new URLSearchParams({
      from: receipt!.kind === 'email' ? 'email' : 'receipt',
      importId: receipt!.id,
      line: String(line.n),
      values: JSON.stringify(line.values),
      ...(p ? { productId: p.id, name: p.name, ...(p.brand && { brand: p.brand }) } : { name: line.name }),
    });
    setChoosing(null);
    router.push(`/add/${categoryId}?${q.toString()}`);
  };

  const isEmail = receipt?.kind === 'email';
  const money = (n: number | null) =>
    n === null ? '' : `${n.toFixed(2)}${receipt?.currency === 'USD' ? '' : ` ${receipt?.currency}`}`;

  return (
    <ScrollView contentContainerStyle={s.screen}>
      <Stack.Screen options={{ title: isEmail ? strings.email.title : strings.photo.receiptTitle }} />
      {!receipt && params.id && <ActivityIndicator />}
      {!receipt && !params.id && (
        <>
          <Text style={s.muted}>{strings.photo.receiptHelp}</Text>
          <Toggle label={strings.photo.keepReceipt} value={keepPhoto} onChange={setKeep} />
          <Button title={strings.photo.camera} onPress={() => void read('camera')} disabled={busy} />
          <Button
            kind="secondary"
            title={strings.photo.library}
            onPress={() => void read('library')}
            disabled={busy}
          />
        </>
      )}
      {busy && (
        <View style={s.row}>
          <ActivityIndicator />
          <Text style={s.text}>{strings.photo.reading}</Text>
        </View>
      )}
      {error && <Text style={s.error}>{error}</Text>}
      {receipt && (
        <>
          <Text style={s.h2}>
            {strings.photo.receiptSummary
              .replace('{store}', receipt.store ?? '—')
              .replace('{date}', receipt.date ?? '—')
              .replace('{count}', String(receipt.lines.length))}
          </Text>
          {isEmail ? (
            receipt.order_number && (
              <Text style={s.muted}>
                {strings.email.orderNumber.replace('{number}', receipt.order_number)}
              </Text>
            )
          ) : (
            <Text style={s.muted}>
              {receipt.media_id ? strings.photo.receiptKept : strings.photo.receiptNotKept}
            </Text>
          )}
          {receipt.confidence != null && receipt.confidence < 70 && (
            <Text style={s.note}>{strings.photo.lowConfidence}</Text>
          )}
          {receipt.lines.map((line) => (
            <View key={line.n} style={s.card}>
              <Text style={s.text}>
                {line.name}
                {line.quantity > 1 ? ` × ${line.quantity}` : ''}
                {line.price !== null ? `  ${money(line.price)}` : ''}
              </Text>
              {line.product && (
                <Text style={s.muted}>
                  {strings.photo.known.replace(
                    '{name}',
                    [line.product.brand, line.product.name].filter(Boolean).join(' '),
                  )}
                </Text>
              )}
              {line.item_id ? (
                <Button
                  kind="secondary"
                  title={`✓ ${strings.photo.added}`}
                  onPress={() => router.push(`/item/${line.item_id}`)}
                />
              ) : choosing === line.n ? (
                <>
                  <Text style={s.muted}>{strings.photo.chooseCategory}</Text>
                  <CategoryList card={false} onPick={(id) => open(line, id)} />
                </>
              ) : (
                <Button
                  title={strings.photo.add}
                  onPress={() => (line.product ? open(line, line.product.category_id) : setChoosing(line.n))}
                />
              )}
            </View>
          ))}
          {isEmail ? (
            <Button kind="secondary" title={strings.email.back} onPress={() => router.back()} />
          ) : (
            <Button
              kind="secondary"
              title={strings.photo.another}
              onPress={() => {
                setReceipt(null);
                router.setParams({ id: undefined });
              }}
            />
          )}
        </>
      )}
    </ScrollView>
  );
}
