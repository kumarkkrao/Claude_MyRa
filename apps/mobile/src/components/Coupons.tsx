import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { strings } from '../i18n';
import { colors, s } from './theme';
import { Icon } from './ui';

export interface Coupon {
  id: string;
  brand: string;
  title: string;
  offer: string;
  description: string | null;
  terms: string | null;
  code: string | null;
  code_format: string | null;
  promo_code: string | null;
  redeem_url: string | null;
  starts_at: string;
  expires_at: string;
  audience: 'all' | 'recall' | 'emails';
  item_id: string | null;
  item_label: string | null;
  used_at: string | null;
  organisation: string;
  code_image_url: string | null;
}

const c = strings.coupons;

/** A coupon as a ticket: the offer large on the left, what it is for on the right. */
export function CouponCard({ coupon, showItem }: { coupon: Coupon; showItem?: boolean }) {
  const used = !!coupon.used_at;
  const tag = coupon.audience === 'recall' ? c.forRecall : coupon.audience === 'emails' ? c.forYou : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${coupon.offer}. ${coupon.title}. ${c.open}`}
      onPress={() => router.push(`/coupon/${coupon.id}`)}
      style={({ pressed }) => [
        s.card,
        { padding: 0, flexDirection: 'row', overflow: 'hidden', opacity: used ? 0.6 : pressed ? 0.85 : 1 },
      ]}
    >
      <View
        style={{
          width: 108,
          backgroundColor: used ? '#eef0f3' : colors.accent,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 10,
          borderRightWidth: 2,
          borderRightColor: colors.surface,
          borderStyle: 'dashed',
        }}
      >
        <Text
          style={{
            color: used ? colors.muted : '#fff',
            fontWeight: '800',
            fontSize: 18,
            textAlign: 'center',
          }}
          numberOfLines={3}
        >
          {coupon.offer}
        </Text>
      </View>
      <View style={{ flex: 1, padding: 14, gap: 4 }}>
        {tag && (
          <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' }}>
            {tag}
          </Text>
        )}
        <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>
          {coupon.title}
        </Text>
        {showItem && coupon.item_label && (
          <Text style={s.muted} numberOfLines={1}>
            {coupon.item_label}
          </Text>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name={used ? 'checkmark-circle' : 'time-outline'} size={14} color={colors.muted} />
          <Text style={[s.muted, { fontSize: 13 }]}>
            {used ? c.used : c.expires.replace('{date}', new Date(coupon.expires_at).toLocaleDateString())}
          </Text>
        </View>
      </View>
      <View style={{ justifyContent: 'center', paddingRight: 10 }}>
        <Icon name="chevron-forward" size={18} color={colors.muted} />
      </View>
    </Pressable>
  );
}

export function CouponList({
  coupons,
  empty,
  showItem,
}: {
  coupons: Coupon[];
  empty: string;
  showItem?: boolean;
}) {
  if (!coupons.length) return <Text style={s.muted}>{empty}</Text>;
  return (
    <View style={{ gap: 10 }}>
      {coupons.map((x) => (
        <CouponCard key={x.id} coupon={x} showItem={showItem} />
      ))}
    </View>
  );
}
