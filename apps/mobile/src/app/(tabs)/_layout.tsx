import { router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlertsButton, BrandTitle, MenuButton } from '../../components/Header';
import { colors } from '../../components/theme';
import { Icon, type IconName } from '../../components/ui';
import { strings } from '../../i18n';

const icon =
  (on: IconName, off: IconName) =>
  ({ focused, color }: { focused: boolean; color: unknown }) => (
    <Icon name={focused ? on : off} color={typeof color === 'string' ? color : colors.muted} size={24} />
  );

/**
 * The header shows ☰ (account menu), MERA and 🔔 (alerts) on every tab.
 * The footer: My items, Expiring, Scan (opens the camera at once) and Add.
 */
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.line,
          // Room for the icon above its label, plus the phone's home-indicator area.
          height: 64 + insets.bottom,
          paddingTop: 4,
          paddingBottom: 4 + insets.bottom,
        },
        headerStyle: { backgroundColor: colors.surface },
        headerShadowVisible: false,
        headerTitleAlign: 'center',
        headerTitle: () => <BrandTitle />,
        headerLeft: () => <MenuButton />,
        headerRight: () => <AlertsButton />,
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{ title: strings.tabs.items, tabBarIcon: icon('home', 'home-outline') }}
      />
      <Tabs.Screen
        name="expiring"
        options={{ title: strings.tabs.expiring, tabBarIcon: icon('calendar', 'calendar-outline') }}
      />
      <Tabs.Screen
        name="scan"
        options={{ title: strings.tabs.scan, tabBarIcon: icon('barcode', 'barcode-outline') }}
        listeners={{
          // Scan opens the camera screen straight away instead of a tab of its own.
          tabPress: (e) => {
            e.preventDefault();
            router.push('/add/scan');
          },
        }}
      />
      <Tabs.Screen
        name="new"
        options={{ title: strings.tabs.add, tabBarIcon: icon('add-circle', 'add-circle-outline') }}
      />
    </Tabs>
  );
}
