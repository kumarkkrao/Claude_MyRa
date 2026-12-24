import { Tabs } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../components/theme';
import { Icon, type IconName } from '../../components/ui';
import { strings } from '../../i18n';
import { useUnread } from '../../lib/unread';

const icon =
  (on: IconName, off: IconName) =>
  ({ focused, color }: { focused: boolean; color: unknown }) => (
    <Icon name={focused ? on : off} color={typeof color === 'string' ? color : colors.muted} size={24} />
  );

/** The four tabs along the bottom: My items, Add, Alerts and Account. */
export default function TabsLayout() {
  const { unread } = useUnread();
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
        headerTitleStyle: { color: colors.fg, fontWeight: '700', fontSize: 18 },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{ title: strings.tabs.items, tabBarIcon: icon('home', 'home-outline') }}
      />
      <Tabs.Screen
        name="new"
        options={{ title: strings.tabs.add, tabBarIcon: icon('add-circle', 'add-circle-outline') }}
      />
      <Tabs.Screen
        name="inbox"
        options={{
          title: strings.tabs.alerts,
          tabBarIcon: icon('notifications', 'notifications-outline'),
          tabBarBadge: unread ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.danger, fontSize: 11 },
        }}
      />
      <Tabs.Screen
        name="account"
        options={{ title: strings.tabs.account, tabBarIcon: icon('person-circle', 'person-circle-outline') }}
      />
    </Tabs>
  );
}
