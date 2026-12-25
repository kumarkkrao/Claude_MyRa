import { router, Stack, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { Button } from '../../components/Button';
import { ProductReviewsSection, type ProductReviews } from '../../components/Reviews';
import { colors, s } from '../../components/theme';
import { strings } from '../../i18n';
import { useLoad } from '../../lib/items';

/**
 * A product opened from its public web address (/products/<name>-<id>): the same address opens
 * here when the app is installed. Shows the reviews and offers to add the product to My items.
 */
export default function ProductLinkScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const id = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(slug ?? '')?.[1] ?? null;
  const { data, error } = useLoad<ProductReviews>(id ? `/v1/products/${id}/reviews` : null);
  if (!id) return <Text style={[s.screen, s.muted]}>{strings.errors.generic}</Text>;
  if (!data)
    return (
      <View style={s.screen}>
        {error ? <Text style={s.error}>{error}</Text> : <ActivityIndicator color={colors.accent} />}
      </View>
    );
  const p = data.product;
  const title = p ? [p.brand, p.name].filter(Boolean).join(' ') : strings.reviews.product;
  return (
    <ScrollView contentContainerStyle={s.screen}>
      <Stack.Screen options={{ title }} />
      <Text style={s.h1}>{title}</Text>
      {p && !data.can_review && !data.mine && (
        <Button
          icon="add-circle-outline"
          title={strings.reviews.addMine}
          onPress={() =>
            router.push({
              pathname: '/add/[categoryId]',
              params: { categoryId: p.category_id, productId: id, brand: p.brand ?? '', name: p.name },
            })
          }
        />
      )}
      <ProductReviewsSection productId={id} />
    </ScrollView>
  );
}
