import { t } from '@mera/config-engine';
import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { colors, s } from '../../components/theme';
import { MenuGroup, MenuRow } from '../../components/ui';
import { language, strings } from '../../i18n';
import { useConfig } from '../../lib/config';
import { confirm } from '../../lib/confirm';
import { ALLOW_DEV_TOKEN } from '../../lib/env';
import { useSession } from '../../lib/session';
import { useMe } from '../../lib/useMe';

/** The Account tab: who you are, your household and plan, alert settings, help, and sign out. */
export default function Account() {
  const { me, ent, reload } = useMe();
  const { bundle } = useConfig();
  const { signOut } = useSession();
  const a = strings.account;
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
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
    <ScrollView contentContainerStyle={s.screen}>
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
          onPress={() => router.push('/account/profile')}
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
          onPress={() => router.push('/account/notifications')}
          last
        />
      </MenuGroup>

      <MenuGroup title={a.sectionHelp}>
        <MenuRow icon="help-circle-outline" label={a.help} onPress={() => router.push('/account/help')} />
        <MenuRow
          icon="shield-checkmark-outline"
          label={a.privacy}
          onPress={() => router.push('/account/privacy')}
        />
        <MenuRow
          icon="information-circle-outline"
          label={a.about}
          onPress={() => router.push('/account/about')}
          last
        />
      </MenuGroup>

      {(ALLOW_DEV_TOKEN || me?.user.is_test || !!me?.staff_roles.length) && (
        <MenuGroup title={a.sectionDeveloper}>
          <MenuRow icon="bug-outline" label={a.debug} onPress={() => router.push('/debug')} last />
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
            await signOut();
            router.replace('/sign-in');
          }}
        />
      </MenuGroup>
    </ScrollView>
  );
}
