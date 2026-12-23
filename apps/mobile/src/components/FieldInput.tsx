import { t, type FormField } from '@mera/config-engine';
import { Pressable, Switch, Text, TextInput, View } from 'react-native';
import { language, strings } from '../i18n';
import { InfoLabel } from './InfoLabel';
import { colors, s } from './theme';

interface Props {
  field: FormField;
  value: unknown;
  error?: string | undefined;
  onChange(v: unknown): void;
}

/**
 * Renders one configured field. The component is chosen by data type only, never by field key,
 * so new fields added in the admin console render without an app release.
 */
export function FieldInput({ field, value, error, onChange }: Props) {
  const a = field.attribute;
  const label = t(a.label, language, a.key);
  const help = t(a.help_text, language);
  const options = (field.picklist?.values ?? []).filter((v) => v.is_active || v.key === value);

  let control: React.ReactNode;
  switch (a.data_type) {
    case 'boolean':
      control = (
        <Switch accessibilityLabel={label} value={value === true} onValueChange={(v) => onChange(v)} />
      );
      break;
    case 'picklist':
      control = (
        <View style={s.row} accessibilityRole="radiogroup" accessibilityLabel={label}>
          {options.map((o) => {
            const on = value === o.key;
            return (
              <Pressable
                key={o.key}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                onPress={() => onChange(on ? null : o.key)}
                style={[s.chip, on && s.chipOn]}
              >
                <Text style={{ color: on ? '#fff' : colors.fg }}>{t(o.label, language, o.key)}</Text>
              </Pressable>
            );
          })}
        </View>
      );
      break;
    case 'multi_picklist': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      control = (
        <View style={s.row} accessibilityLabel={label}>
          {options.map((o) => {
            const on = list.includes(o.key);
            return (
              <Pressable
                key={o.key}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                onPress={() => onChange(on ? list.filter((k) => k !== o.key) : [...list, o.key])}
                style={[s.chip, on && s.chipOn]}
              >
                <Text style={{ color: on ? '#fff' : colors.fg }}>{t(o.label, language, o.key)}</Text>
              </Pressable>
            );
          })}
        </View>
      );
      break;
    }
    case 'number':
      control = (
        <TextInput
          accessibilityLabel={label}
          style={s.input}
          keyboardType="numeric"
          value={value === undefined || value === null ? '' : String(value)}
          onChangeText={(txt) => onChange(txt === '' ? null : Number.isNaN(Number(txt)) ? txt : Number(txt))}
        />
      );
      break;
    case 'decimal_unit': {
      const v = (value ?? {}) as { value?: number; unit?: string };
      control = (
        <View style={{ gap: 8 }}>
          <TextInput
            accessibilityLabel={label}
            style={s.input}
            keyboardType="decimal-pad"
            value={v.value === undefined ? '' : String(v.value)}
            onChangeText={(txt) =>
              onChange(txt === '' ? null : { ...v, value: Number(txt), unit: v.unit ?? a.units?.[0] })
            }
          />
          {a.units && a.units.length > 1 && (
            <View style={s.row}>
              {a.units.map((u) => (
                <Pressable
                  key={u}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: v.unit === u }}
                  onPress={() => onChange({ ...v, unit: u })}
                  style={[s.chip, v.unit === u && s.chipOn]}
                >
                  <Text style={{ color: v.unit === u ? '#fff' : colors.fg }}>{u}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      );
      break;
    }
    case 'photo':
    case 'file':
      control = <Text style={s.muted}>{strings.form.photoSoon}</Text>;
      break;
    case 'date':
      // Digits only, with the dashes added as you type: 20270115 → 2027-01-15.
      control = (
        <TextInput
          accessibilityLabel={label}
          style={s.input}
          keyboardType="number-pad"
          maxLength={10}
          placeholder={strings.form.datePlaceholder}
          value={typeof value === 'string' ? value : ''}
          onChangeText={(txt) => {
            const v = typeDate(typeof value === 'string' ? value : '', txt);
            onChange(v === '' ? null : v);
          }}
        />
      );
      break;
    default:
      control = (
        <TextInput
          accessibilityLabel={label}
          style={[s.input, a.data_type === 'long_text' && { minHeight: 96, textAlignVertical: 'top' }]}
          multiline={a.data_type === 'long_text'}
          autoCapitalize={a.data_type === 'url' ? 'none' : 'sentences'}
          keyboardType={a.data_type === 'url' ? 'url' : 'default'}
          placeholder={undefined}
          value={typeof value === 'string' ? value : ''}
          onChangeText={(txt) => onChange(txt === '' ? null : txt)}
        />
      );
  }

  return (
    <View style={{ gap: 6 }}>
      <InfoLabel label={label} required={field.required} guide={t(a.find_guide ?? null, language) || null} />
      {help ? <Text style={s.muted}>{help}</Text> : null}
      {control}
      {error ? (
        <Text style={s.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** Format a date as it is typed (YYYY-MM-DD). Deleting a dash deletes the digit before it. */
export function typeDate(prev: string, typed: string): string {
  let digits = typed.replace(/\D/g, '').slice(0, 8);
  if (typed.length < prev.length && digits === prev.replace(/\D/g, '')) digits = digits.slice(0, -1);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
}
