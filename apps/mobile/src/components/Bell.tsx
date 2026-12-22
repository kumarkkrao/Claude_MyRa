import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { strings } from '../i18n';
import { api } from '../lib/api';
import { colors } from './theme';

/** Header bell with the unread count; refreshes whenever the screen comes back into view. */
export function Bell() {
  const [unread, setUnread] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      const load = () =>
        api<{ unread: number }>('GET', '/v1/inbox/unread-count').then(
          (r) => live && setUnread(r.unread),
          () => undefined,
        );
      void load();
      const t = setInterval(load, 15_000);
      return () => {
        live = false;
        clearInterval(t);
      };
    }, []),
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${strings.inbox.title}${unread ? `, ${unread}` : ''}`}
      onPress={() => router.push('/inbox')}
      style={{ padding: 8, minWidth: 48, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={{ fontSize: 22 }}>🔔</Text>
      {unread > 0 && (
        <View
          style={{
            position: 'absolute',
            top: 2,
            right: 2,
            backgroundColor: colors.danger,
            borderRadius: 10,
            minWidth: 20,
            paddingHorizontal: 5,
          }}
        >
          <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700', textAlign: 'center' }}>
            {unread > 99 ? '99+' : unread}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

export const LEVEL_COLORS: Record<string, { bg: string; fg: string }> = {
  exact: { bg: '#fde7e7', fg: colors.danger },
  likely: { bg: '#fff1dc', fg: '#8a4b00' },
  possible: { bg: '#fdf6d8', fg: '#6b5900' },
  not_affected: { bg: '#eef0f2', fg: colors.muted },
};

export function LevelBadge({ level }: { level: string }) {
  const c = LEVEL_COLORS[level] ?? LEVEL_COLORS.possible!;
  return (
    <View
      style={{
        backgroundColor: c.bg,
        borderRadius: 99,
        paddingHorizontal: 10,
        paddingVertical: 3,
        alignSelf: 'flex-start',
      }}
    >
      <Text style={{ color: c.fg, fontWeight: '700', fontSize: 13 }}>{strings.levels[level] ?? level}</Text>
    </View>
  );
}
