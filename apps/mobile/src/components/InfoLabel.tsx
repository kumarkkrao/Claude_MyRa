import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { strings } from '../i18n';
import { colors, s } from './theme';

/** A field label with an (i) that opens "where to find it and what it looks like". */
export function InfoLabel({
  label,
  required,
  guide,
}: {
  label: string;
  required?: boolean;
  guide?: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={s.text}>
          {label}
          {required ? <Text style={s.error}> *</Text> : null}
        </Text>
        {guide ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${strings.form.whereToFind}: ${label}`}
            accessibilityState={{ expanded: open }}
            hitSlop={10}
            onPress={() => setOpen((o) => !o)}
            style={{
              width: 22,
              height: 22,
              borderRadius: 11,
              borderWidth: 1.5,
              borderColor: colors.accent,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: open ? colors.accent : 'transparent',
            }}
          >
            <Text style={{ color: open ? '#fff' : colors.accent, fontWeight: '700', fontSize: 13 }}>i</Text>
          </Pressable>
        ) : null}
      </View>
      {open && guide ? (
        <View style={s.note}>
          <Text style={[s.text, { fontWeight: '600' }]}>{strings.form.whereToFind}</Text>
          <Text style={s.text}>{guide}</Text>
        </View>
      ) : null}
    </View>
  );
}
