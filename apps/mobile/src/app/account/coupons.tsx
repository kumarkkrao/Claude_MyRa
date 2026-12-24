import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { RefreshControl, ScrollView, Text } from 'react-native';
import { CouponList, type Coupon } from '../../components/Coupons';
import { s } from '../../components/theme';
import { EmptyState } from '../../components/ui';
import { strings } from '../../i18n';
import { useLoad } from '../../lib/items';

/** Every coupon the person can use now, soonest to expire first; used ones last. */
export default function MyCoupons() {
  const { data, error, loading, reload } = useLoad<{ data: Coupon[] }>('/v1/coupons');
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  return (
    <ScrollView
      contentContainerStyle={s.screen}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
    >
      {error && <Text style={s.error}>{error}</Text>}
      {data && data.data.length === 0 ? (
        <EmptyState icon="pricetags-outline" text={strings.coupons.noneAll} />
      ) : (
        <CouponList coupons={data?.data ?? []} empty="" showItem />
      )}
    </ScrollView>
  );
}
