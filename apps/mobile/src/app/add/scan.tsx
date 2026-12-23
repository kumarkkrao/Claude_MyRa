import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { CategoryList } from '../../components/CategoryList';
import { Button } from '../../components/Button';
import { s } from '../../components/theme';
import { strings } from '../../i18n';
import { api } from '../../lib/api';
import { useConfig } from '../../lib/config';

interface Lookup {
  scan: {
    barcode: string | null;
    gtin: string | null;
    lot: string | null;
    serial: string | null;
    expiry: string | null;
    bestBefore: string | null;
    manufactured: string | null;
    ndc: string | null;
    vin: string | null;
  };
  product: { id: string; category_id: string; brand: string | null; name: string } | null;
  suggestion?: {
    provider: string;
    provider_name: string;
    brand: string | null;
    name: string;
    category_key: string;
    size: string | null;
    values: Record<string, string | number>;
  } | null;
  external?: 'asked' | 'not_entitled' | 'skipped';
}

/**
 * Scan a barcode (UPC, EAN) or a GS1 code (DataMatrix, QR): the product comes from Mera's catalogue,
 * and lot, expiry and serial from the code itself. Everything ends on the usual confirm screen.
 */
export default function Scan() {
  const { bundle } = useConfig();
  const [permission, requestPermission] = useCameraPermissions();
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState<Lookup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const look = async (code: string, symbology?: string) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      const q = new URLSearchParams({ code, ...(symbology && { symbology }) });
      const r = await api<Lookup>('GET', `/v1/catalog/lookup?${q.toString()}`);
      if (!r.scan.barcode && !r.scan.gtin && !r.scan.vin) {
        setError(strings.scan.notBarcode);
        busy.current = false;
        return;
      }
      if (r.product) return confirm(r, r.product.category_id);
      // An outside database knew it: open its category's form with the details filled in.
      const suggested = r.suggestion && cats.find((c) => c.key === r.suggestion!.category_key);
      if (suggested) return confirm(r, suggested.id);
      // A VIN is a car and a drug code a medicine, even when no database knows the product.
      const byCode = r.scan.vin ? 'vehicles.cars' : r.scan.ndc ? 'medicine.otc' : null;
      const byCodeId = byCode && cats.find((c) => c.key === byCode);
      if (byCodeId) return confirm(r, byCodeId.id);
      setResult(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      busy.current = false;
    }
  };

  const confirm = (r: Lookup, categoryId: string) => {
    const v = r.scan;
    const q = new URLSearchParams({
      from: 'scan',
      ...(r.product && { productId: r.product.id, name: r.product.name }),
      ...(r.product?.brand && { brand: r.product.brand }),
      ...((v.barcode ?? v.gtin) && { upc: (v.barcode ?? v.gtin)! }),
      ...(v.lot && { lot: v.lot }),
      ...(v.expiry && { expiry: v.expiry }),
      ...(v.bestBefore && { bestBefore: v.bestBefore }),
      ...(v.serial && { serial: v.serial }),
      ...(v.manufactured && { manufactured: v.manufactured }),
      ...(v.ndc && { ndc: v.ndc }),
      ...(!r.product &&
        r.suggestion && {
          source: r.suggestion.provider,
          sourceName: r.suggestion.provider_name,
          name: [r.suggestion.name, r.suggestion.size].filter(Boolean).join(', '),
          ...(r.suggestion.brand && { brand: r.suggestion.brand }),
        }),
      ...(v.vin && { values: JSON.stringify({ vin: v.vin, ...r.suggestion?.values }) }),
      ...(!v.vin && r.suggestion?.values && { values: JSON.stringify(r.suggestion.values) }),
    });
    router.replace(`/add/${categoryId}?${q.toString()}`);
  };

  // Accept a code only when the camera reads the same value twice in a row: one-off misreads
  // (a barcode caught at an angle) can still pass the check digit.
  const lastRead = useRef<{ data: string; at: number } | null>(null);
  const cats = (bundle?.categories ?? []).filter((c) => c.is_active);
  const onScanned = (e: BarcodeScanningResult) => {
    const now = Date.now();
    const prev = lastRead.current;
    lastRead.current = { data: e.data, at: now };
    if (prev && prev.data === e.data && now - prev.at < 2000) void look(e.data, e.type);
  };

  return (
    <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: strings.scan.title }} />
      {!result && (
        <>
          <Text style={s.muted}>{strings.scan.help}</Text>
          {permission?.granted ? (
            <View style={{ height: 320, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000' }}>
              <CameraView
                style={{ flex: 1 }}
                facing="back"
                barcodeScannerSettings={{
                  barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'datamatrix', 'qr', 'code128', 'code39'],
                }}
                onBarcodeScanned={onScanned}
              />
            </View>
          ) : permission && !permission.canAskAgain ? (
            <Text style={s.error}>{strings.scan.noCamera}</Text>
          ) : (
            <>
              <Text style={s.text}>{strings.scan.permission}</Text>
              <Button title={strings.scan.allow} onPress={() => void requestPermission()} />
            </>
          )}
          <Text style={s.h2}>{strings.scan.typed}</Text>
          <TextInput
            style={s.input}
            value={typed}
            onChangeText={setTyped}
            keyboardType="number-pad"
            placeholder="012345678905"
            accessibilityLabel={strings.scan.typed}
          />
          <Button
            title={strings.scan.look}
            disabled={typed.trim().length < 8}
            onPress={() => void look(typed.trim())}
          />
        </>
      )}
      {error && <Text style={s.error}>{error}</Text>}
      {result && (
        <View style={s.card}>
          <Text style={s.text}>
            {result.scan.barcode ?? result.scan.gtin ?? result.scan.vin}
            {result.scan.lot ? ` · lot ${result.scan.lot}` : ''}
            {result.scan.expiry ? ` · exp ${result.scan.expiry}` : ''}
          </Text>
          <Text style={s.muted}>{strings.scan.unknown}</Text>
          {result.external === 'not_entitled' && <Text style={s.muted}>{strings.scan.premiumLookup}</Text>}
          <CategoryList card={false} onPick={(id) => confirm(result, id)} />
          <Button
            kind="secondary"
            title={strings.scan.again}
            onPress={() => {
              busy.current = false;
              setResult(null);
            }}
          />
        </View>
      )}
    </ScrollView>
  );
}
