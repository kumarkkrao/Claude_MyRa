import { Pressable, Switch, Text } from 'react-native';
import { s } from './theme';

/** A yes/no choice with its label; the whole row can be tapped. */
export function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange(v: boolean): void;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={[s.row, { flexWrap: 'nowrap' }]}
    >
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
      <Text style={[s.text, { flexShrink: 1 }]}>{label}</Text>
    </Pressable>
  );
}
