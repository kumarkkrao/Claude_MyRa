import * as Brightness from 'expo-brightness';
import * as Clipboard from 'expo-clipboard';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Linking, Platform, ScrollView, Text, View } from 'react-native';
import { Button } from '../../components/Button';
import type { Coupon } from '../../components/Coupons';
import { colors, s } from '../../components/theme';
import { strings } from '../../i18n';
import { api } from '../../lib/api';
import { API_URL } from '../../lib/env';
import { useLoad } from '../../lib/items';

const c = strings.coupons;

/** One coupon, big enough to scan at the till: the code, the promo code and the maker's link. */
export default function CouponScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, reload } = useLoad<Coupon>(`/v1/coupons/${id}`);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  // Scanners read a bright screen best: turn it up while the coupon is open (phones only).
  useEffect(() => {
    if (Platform.OS === 'web' || !data?.code) return;
    let before: number | null = null;
    void (async () => {
      try {
        before = await Brightness.getBrightnessAsync();
        await Brightness.setBrightnessAsync(1);
      } catch {
        // Not allowed on this phone: the hint below says what to do.
      }
    })();
    return () => {
      if (before != null) void Brightness.setBrightnessAsync(before).catch(() => undefined);
    };
  }, [data?.code]);

  if (!data)
    return (
      <View style={s.screen}>
        {error ? <Text style={s.muted}>{c.gone}</Text> : <ActivityIndicator color={colors.accent} />}
      </View>
    );
  const twoD = data.code_format === 'qr' || data.code_format === 'datamatrix';
  return (
    <ScrollView contentContainerStyle={s.screen}>
      <Stack.Screen options={{ title: data.brand }} />
      <View style={[s.card, { alignItems: 'center', gap: 10, paddingVertical: 22 }]}>
        <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 30, textAlign: 'center' }}>
          {data.offer}
        </Text>
        <Text style={[s.text, { fontWeight: '600', textAlign: 'center' }]}>{data.title}</Text>
        <Text style={s.muted}>{c.from.replace('{org}', data.organisation)}</Text>
        {data.audience === 'recall' && <Text style={s.note}>{c.forRecall}</Text>}
        {data.code_image_url && (
          <View style={{ width: '100%', alignItems: 'center', gap: 8, marginTop: 6 }}>
            <Text style={s.muted}>{c.scan}</Text>
            <View
              style={{
                backgroundColor: '#fff',
                padding: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.line,
                width: '100%',
                maxWidth: twoD ? 280 : 460,
              }}
            >
              <Image
                accessibilityLabel={`${data.code_format} ${data.code}`}
                source={{ uri: API_URL + data.code_image_url }}
                style={{ width: '100%', aspectRatio: twoD ? 1 : 2.4 }}
                resizeMode="contain"
              />
            </View>
            <Text style={[s.text, { letterSpacing: 2 }]} selectable>
              {data.code}
            </Text>
            <Text style={[s.muted, { fontSize: 12, textAlign: 'center' }]}>{c.brightness}</Text>
          </View>
        )}
      </View>

      {data.promo_code && (
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.muted}>{c.promo}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text
              style={{ flex: 1, fontSize: 22, fontWeight: '700', letterSpacing: 1.5, color: colors.fg }}
              selectable
            >
              {data.promo_code}
            </Text>
            <Button
              kind="secondary"
              icon={copied ? 'checkmark' : 'copy-outline'}
              title={copied ? c.copied : c.copy}
              onPress={async () => {
                await Clipboard.setStringAsync(data.promo_code!);
                setCopied(true);
              }}
            />
          </View>
        </View>
      )}
      {data.redeem_url && (
        <Button
          kind="secondary"
          icon="open-outline"
          title={c.redeem}
          onPress={() => void Linking.openURL(data.redeem_url!)}
        />
      )}
      {data.description && <Text style={s.text}>{data.description}</Text>}
      <Text style={s.muted}>
        {c.expires.replace('{date}', new Date(data.expires_at).toLocaleDateString())}
      </Text>
      {data.terms && (
        <>
          <Text style={s.section}>{c.terms}</Text>
          <Text style={s.muted}>{data.terms}</Text>
        </>
      )}
      <Button
        kind={data.used_at ? 'secondary' : 'primary'}
        icon={data.used_at ? 'arrow-undo-outline' : 'checkmark-circle-outline'}
        title={data.used_at ? c.markUnused : c.markUsed}
        busy={busy}
        onPress={async () => {
          setBusy(true);
          try {
            await api('POST', `/v1/coupons/${data.id}/used`, { used: !data.used_at });
            await reload();
          } finally {
            setBusy(false);
          }
        }}
      />
    </ScrollView>
  );
}
