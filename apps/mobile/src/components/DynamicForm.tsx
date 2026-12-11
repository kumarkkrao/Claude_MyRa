import { evaluate, type CategoryForm, type FieldError } from '@mera/config-engine';
import { Text, View } from 'react-native';
import { strings } from '../i18n';
import { FieldInput } from './FieldInput';
import { s } from './theme';

/** A form built entirely from the category's configuration (sections, order, visibility, required). */
export function DynamicForm({
  form,
  values,
  errors,
  onChange,
}: {
  form: CategoryForm;
  values: Record<string, unknown>;
  errors: FieldError[];
  onChange(key: string, v: unknown): void;
}) {
  return (
    <View style={{ gap: 16 }}>
      {form.sections.map((section) => {
        const fields = section.fields.filter((f) => evaluate(f.visibilityRule, values));
        if (fields.length === 0) return null;
        return (
          <View key={section.key} style={{ gap: 14 }}>
            <Text style={s.h2} accessibilityRole="header">
              {strings.sections[section.key] ?? section.key}
            </Text>
            {fields.map((f) => (
              <FieldInput
                key={f.key}
                field={f}
                value={values[f.key]}
                error={errors.find((e) => e.field === f.key)?.message}
                onChange={(v) => onChange(f.key, v)}
              />
            ))}
          </View>
        );
      })}
    </View>
  );
}
