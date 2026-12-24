import { Text, View } from 'react-native';
import { strings } from '../i18n';
import { colors } from './theme';

export const LEVEL_COLORS: Record<string, { bg: string; fg: string }> = {
  exact: { bg: colors.dangerSoft, fg: colors.danger },
  likely: { bg: colors.warnSoft, fg: colors.warn },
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
