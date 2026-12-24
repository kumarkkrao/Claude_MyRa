import { t } from '@mera/config-engine';
import { router } from 'expo-router';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, s } from './theme';
import { Icon, MenuGroup, MenuRow } from './ui';
import { language, strings } from '../i18n';
import { useConfig } from '../lib/config';
import { confirm } from '../lib/confirm';
import { ALLOW_DEV_TOKEN } from '../lib/env';
import { useSession } from '../lib/session';
import { useMe } from '../lib/useMe';

const MenuContext = createContext<{ openMenu(): void }>({ openMenu: () => undefined });
export const useAccountMenu = () => useContext(MenuContext);

/** Holds the account menu that slides in from the left when the ☰ button in the header is tapped. */
export function AccountMenuProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const { width } = useWindowDimensions();
  const panel = Math.min(340, width * 0.86);
  const x = useRef(new Animated.Value(-panel)).current;
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (visible) Animated.timing(x, { toValue: 0, duration: 200, useNativeDriver: false }).start();
  }, [visible, x]);
  const close = (then?: () => void) =>
    Animated.timing(x, { toValue: -panel, duration: 160, useNativeDriver: false }).start(() => {
      setVisible(false);
      then?.();
    });
  return (
    <MenuContext.Provider value={{ openMenu: () => setVisible(true) }}>
      {children}
      <Modal visible={visible} transparent animationType="fade" onRequestClose={() => close()}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.account.close}
          onPress={() => close()}
          style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(16,24,40,0.4)' }}
        />
        <Animated.View
          accessibilityViewIsModal
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: x,
            width: panel,
            backgroundColor: colors.bg,
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
            boxShadow: '4px 0px 24px rgba(16, 24, 40, 0.18)',
          }}
        >
          {visible && <AccountMenu go={(path) => close(() => router.push(path))} close={close} />}
        </Animated.View>
      </Modal>
    </MenuContext.Provider>
  );
}

/** The menu: who you are, your household and plan, alert settings, help, and sign out. */
function AccountMenu({
  go,
  close,
}: {
  go(
    path:
      | '/account/profile'
      | '/account/notifications'
      | '/account/help'
      | '/account/privacy'
      | '/account/about'
      | '/account/coupons'
      | '/account/feedback'
      | '/debug',
  ): void;
  close(then?: () => void): void;
}) {
  const { me, ent } = useMe();
  const { bundle } = useConfig();
  const { signOut } = useSession();
  const a = strings.account;
  const household = me?.households[0];
  const plan = bundle?.plans.find((p) => p.key === (ent?.plan_key ?? household?.plan_key));
  const planName = plan ? t(plan.name, language, plan.key) : (ent?.plan_key ?? '—');
  const name = me?.user.display_name;
  const initials = (name ?? me?.user.email ?? '?')
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

  return (
    <ScrollView contentContainerStyle={[s.screen, { paddingTop: 12 }]}>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={[s.h1, { color: colors.accent, letterSpacing: 1 }]}>{strings.appName}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.account.close}
          onPress={() => close()}
          style={{ padding: 8 }}
        >
          <Icon name="close" size={26} color={colors.muted} />
        </Pressable>
      </View>
      <View style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 14 }]}>
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            backgroundColor: colors.accent,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: '#fff', fontSize: 20, fontWeight: '700' }}>{initials}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[s.text, { fontSize: 18, fontWeight: '700' }]} numberOfLines={1}>
            {name ?? a.addName}
          </Text>
          <Text style={s.muted} numberOfLines={1}>
            {me?.user.email ?? ''}
          </Text>
          <View style={[s.row, { marginTop: 4 }]}>
            <View
              style={{
                backgroundColor: colors.accentSoft,
                borderRadius: 99,
                paddingHorizontal: 10,
                paddingVertical: 3,
              }}
            >
              <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13 }}>{planName}</Text>
            </View>
            {ent?.trial_all_features && <Text style={[s.muted, { fontSize: 13 }]}>{a.trial}</Text>}
          </View>
        </View>
      </View>

      <MenuGroup title={a.sectionAccount}>
        <MenuRow
          icon="person-outline"
          label={a.profile}
          detail={a.profileDetail}
          onPress={() => go('/account/profile')}
        />
        <MenuRow
          icon="people-outline"
          label={a.household}
          detail={[
            household ? `${household.name} · ${a.roles[household.role] ?? household.role}` : null,
            a.householdDetail,
          ]
            .filter(Boolean)
            .join('\n')}
        />
        <MenuRow icon="card-outline" label={a.plan} value={planName} detail={a.planDetail} last />
      </MenuGroup>

      <MenuGroup title={a.sectionAlerts}>
        <MenuRow
          icon="notifications-outline"
          label={a.notifications}
          detail={a.notificationsDetail}
          onPress={() => go('/account/notifications')}
          last
        />
      </MenuGroup>

      <MenuGroup title={a.sectionShopping}>
        <MenuRow
          icon="pricetags-outline"
          label={a.coupons}
          detail={a.couponsDetail}
          onPress={() => go('/account/coupons')}
          last
        />
      </MenuGroup>

      <MenuGroup title={a.sectionHelp}>
        <MenuRow icon="help-circle-outline" label={a.help} onPress={() => go('/account/help')} />
        <MenuRow
          icon="chatbubbles-outline"
          label={a.feedback}
          detail={a.feedbackDetail}
          onPress={() => go('/account/feedback')}
        />
        <MenuRow icon="shield-checkmark-outline" label={a.privacy} onPress={() => go('/account/privacy')} />
        <MenuRow
          icon="information-circle-outline"
          label={a.about}
          onPress={() => go('/account/about')}
          last
        />
      </MenuGroup>

      {(ALLOW_DEV_TOKEN || me?.user.is_test || !!me?.staff_roles.length) && (
        <MenuGroup title={a.sectionDeveloper}>
          <MenuRow icon="bug-outline" label={a.debug} onPress={() => go('/debug')} last />
        </MenuGroup>
      )}

      <MenuGroup>
        <MenuRow
          icon="log-out-outline"
          label={a.signOut}
          danger
          last
          onPress={async () => {
            if (!(await confirm(a.signOutAsk, undefined, a.signOut, a.cancel))) return;
            close(async () => {
              await signOut();
              router.replace('/sign-in');
            });
          }}
        />
      </MenuGroup>
    </ScrollView>
  );
}
