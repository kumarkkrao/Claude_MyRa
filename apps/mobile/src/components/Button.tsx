import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { colors, s } from './theme';
import { Icon, type IconName } from './ui';

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  icon,
  busy,
}: {
  title: string;
  onPress(): void;
  kind?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  icon?: IconName;
  busy?: boolean;
}) {
  const primary = kind === 'primary';
  const tint = primary ? '#fff' : kind === 'danger' ? colors.danger : colors.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        primary ? s.button : s.secondary,
        kind === 'danger' && { borderColor: '#f3c1bb' },
        { opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {busy ? <ActivityIndicator color={tint} /> : icon && <Icon name={icon} size={20} color={tint} />}
        <Text style={[primary ? s.buttonText : s.secondaryText, { color: tint }]}>{title}</Text>
      </View>
    </Pressable>
  );
}
