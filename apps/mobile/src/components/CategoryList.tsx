import { t } from '@mera/config-engine';
import { Pressable, Text, View } from 'react-native';
import { language } from '../i18n';
import { categoryTree } from '../lib/categories';
import { useConfig } from '../lib/config';
import { colors, s } from './theme';

/**
 * The category tree to choose from. A main category with sub-categories is a heading: the sub-category
 * decides which details are asked for (a car's VIN, a medicine's drug code), so it must be chosen.
 */
export function CategoryList({
  onPick,
  card = true,
}: {
  onPick: (categoryId: string) => void;
  card?: boolean;
}) {
  const { bundle } = useConfig();
  return (
    <View style={{ gap: 12 }}>
      {categoryTree(bundle).map(({ root, children }) => (
        <View key={root.id} style={card ? s.card : undefined}>
          {children.length ? (
            <Text style={[s.text, { fontWeight: '600' }]}>{t(root.name, language, root.key)}</Text>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => onPick(root.id)}
              style={{ paddingVertical: 4 }}
            >
              <Text style={{ color: colors.accent, fontSize: 16, fontWeight: '600' }}>
                {t(root.name, language, root.key)}
              </Text>
            </Pressable>
          )}
          {children.map((child) => (
            <Pressable
              key={child.id}
              accessibilityRole="button"
              onPress={() => onPick(child.id)}
              style={{ paddingVertical: 8, paddingLeft: 12 }}
            >
              <Text style={{ color: colors.accent, fontSize: 16 }}>{t(child.name, language, child.key)}</Text>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}
