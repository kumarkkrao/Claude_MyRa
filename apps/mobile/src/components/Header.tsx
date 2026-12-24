import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { strings } from '../i18n';
import { useUnread } from '../lib/unread';
import { useAccountMenu } from './AccountMenu';
import { colors } from './theme';
import { Icon } from './ui';

const hit = {
  padding: 10,
  minWidth: 44,
  minHeight: 44,
  alignItems: 'center',
  justifyContent: 'center',
} as const;

/** ☰ at the top left: opens the account menu. */
export function MenuButton() {
  const { openMenu } = useAccountMenu();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={strings.account.open}
      onPress={openMenu}
      style={[hit, { marginLeft: 4 }]}
    >
      <Icon name="menu" size={26} color={colors.fg} />
    </Pressable>
  );
}

/** The app's name in the header. */
export function BrandTitle() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} accessibilityRole="header">
      <Icon name="shield-checkmark" size={22} color={colors.accent} />
      <Text style={{ fontSize: 20, fontWeight: '800', color: colors.accent, letterSpacing: 1.5 }}>
        {strings.appName}
      </Text>
    </View>
  );
}

/** 🔔 at the top right with the unread count: opens Alerts. */
export function AlertsButton() {
  const { unread } = useUnread();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${strings.inbox.title}${unread ? `, ${strings.inbox.unreadCount.replace('{count}', String(unread))}` : ''}`}
      onPress={() => router.push('/inbox')}
      style={[hit, { marginRight: 4 }]}
    >
      <Icon name={unread ? 'notifications' : 'notifications-outline'} size={25} color={colors.fg} />
      {unread > 0 && (
        <View
          style={{
            position: 'absolute',
            top: 4,
            right: 2,
            backgroundColor: colors.danger,
            borderRadius: 10,
            minWidth: 19,
            paddingHorizontal: 4,
            borderWidth: 2,
            borderColor: colors.surface,
          }}
        >
          <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800', textAlign: 'center' }}>
            {unread > 99 ? '99+' : unread}
          </Text>
        </View>
      )}
    </Pressable>
  );
}
