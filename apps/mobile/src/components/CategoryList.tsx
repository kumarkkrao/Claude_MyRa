import { t } from '@mera/config-engine';
import { Pressable, Text, View } from 'react-native';
import { language } from '../i18n';
import { categoryTree } from '../lib/categories';
import { useConfig } from '../lib/config';
import { colors, s } from './theme';
import { CategoryIcon, Icon, useColumns } from './ui';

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
  const columns = useColumns();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      {categoryTree(bundle).map(({ root, children }) => (
        <View
          key={root.id}
          style={[
            card ? [s.card, { padding: 0, gap: 0, overflow: 'hidden' as const }] : undefined,
            { flexBasis: card && columns > 1 ? '48%' : '100%', flexGrow: 1 },
          ]}
        >
          <Pressable
            accessibilityRole={children.length ? 'header' : 'button'}
            disabled={!!children.length}
            onPress={() => onPick(root.id)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              padding: 12,
              backgroundColor: pressed ? '#f2f4f7' : 'transparent',
            })}
          >
            <CategoryIcon icon={root.icon} size={18} />
            <Text style={[s.text, { fontWeight: '700', flex: 1 }]}>{t(root.name, language, root.key)}</Text>
            {!children.length && <Icon name="chevron-forward" size={18} color={colors.muted} />}
          </Pressable>
          {children.map((child) => (
            <Pressable
              key={child.id}
              accessibilityRole="button"
              onPress={() => onPick(child.id)}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingVertical: 12,
                paddingLeft: 60,
                paddingRight: 12,
                minHeight: 48,
                borderTopWidth: 1,
                borderTopColor: colors.line,
                backgroundColor: pressed ? '#f2f4f7' : 'transparent',
              })}
            >
              <Text style={{ color: colors.accent, fontSize: 16, flex: 1 }}>
                {t(child.name, language, child.key)}
              </Text>
              <Icon name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}
