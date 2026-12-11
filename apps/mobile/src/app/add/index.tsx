import { t } from '@mera/config-engine';
import { router } from 'expo-router';
import { Pressable, ScrollView, Text } from 'react-native';
import { colors, s } from '../../components/theme';
import { language } from '../../i18n';
import { useConfig } from '../../lib/config';

/** Category picker: the tree comes from configuration. */
export default function ChooseCategory() {
  const { bundle } = useConfig();
  const cats = (bundle?.categories ?? []).filter((c) => c.is_active);
  const roots = cats.filter((c) => !c.parent_id);
  return (
    <ScrollView contentContainerStyle={s.screen}>
      {roots.map((root) => (
        <Pressable
          key={root.id}
          accessibilityRole="button"
          onPress={() => router.push(`/add/${root.id}`)}
          style={s.card}
        >
          <Text style={s.text}>{t(root.name, language, root.key)}</Text>
          {cats
            .filter((c) => c.parent_id === root.id)
            .map((child) => (
              <Pressable
                key={child.id}
                accessibilityRole="button"
                onPress={() => router.push(`/add/${child.id}`)}
                style={{ paddingVertical: 8, paddingLeft: 12 }}
              >
                <Text style={{ color: colors.accent, fontSize: 16 }}>
                  {t(child.name, language, child.key)}
                </Text>
              </Pressable>
            ))}
        </Pressable>
      ))}
    </ScrollView>
  );
}
