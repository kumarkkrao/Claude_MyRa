import { buildCategoryForm, defaultValues, t, validateValues, type FieldError } from '@mera/config-engine';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { Button } from '../../components/Button';
import { DynamicForm } from '../../components/DynamicForm';
import { s } from '../../components/theme';
import { language, strings } from '../../i18n';
import { useConfig } from '../../lib/config';

/**
 * The confirm screen every entry mode ends on, built from the category's configuration.
 * Phase 1 validates on the device with the same rules the API enforces; saving arrives in Phase 2.
 */
export default function AddItem() {
  const { categoryId } = useLocalSearchParams<{ categoryId: string }>();
  const { bundle } = useConfig();
  const form = useMemo(
    () => (bundle && categoryId ? buildCategoryForm(bundle, categoryId) : null),
    [bundle, categoryId],
  );
  const [values, setValues] = useState<Record<string, unknown>>(() => (form ? defaultValues(form) : {}));
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [checked, setChecked] = useState(false);

  if (!form) return <Text style={s.muted}>…</Text>;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: t(form.category.name, language, form.category.key) }} />
      <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
        <DynamicForm
          form={form}
          values={values}
          errors={errors}
          onChange={(k, v) => {
            const next = { ...values, [k]: v };
            setValues(next);
            if (checked) setErrors(validateValues(form, next, { language, today }).errors);
          }}
        />
        <Button
          title={strings.form.save}
          onPress={() => {
            setChecked(true);
            setErrors(validateValues(form, values, { language, today }).errors);
          }}
        />
        {checked && errors.length === 0 && <Text style={s.ok}>{strings.form.valid}</Text>}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
