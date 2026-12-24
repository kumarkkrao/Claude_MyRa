import { t } from '@mera/config-engine';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Button } from '../../components/Button';
import { colors, s } from '../../components/theme';
import { language as appLanguage, strings } from '../../i18n';
import { api } from '../../lib/api';
import { useConfig } from '../../lib/config';
import { useMe } from '../../lib/useMe';

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  fr: 'Français',
  es: 'Español',
  de: 'Deutsch',
};

/** Edit name, country, time zone and language. Countries are the ones turned on in configuration. */
export default function Profile() {
  const { me } = useMe();
  const { bundle } = useConfig();
  const p = strings.profile;
  const [name, setName] = useState('');
  const [country, setCountry] = useState('');
  const [zone, setZone] = useState('');
  const [lang, setLang] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!me) return;
    setName(me.user.display_name ?? '');
    setCountry(me.user.country);
    setZone(me.user.time_zone);
    setLang(me.user.language);
  }, [me]);
  const phoneZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const countries = (bundle?.countries ?? []).filter((c) => c.is_enabled);
  const languages = countries.find((c) => c.code === country)?.languages ?? ['en'];

  const save = async () => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      await api('PATCH', '/v1/me', {
        display_name: name.trim() || null,
        country,
        time_zone: zone,
        language: lang,
      });
      setMsg(p.saved);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const choice = (on: boolean, label: string, onPress: () => void) => (
    <Pressable
      key={label}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[s.chip, on && s.chipOn]}
    >
      <Text style={{ color: on ? '#fff' : colors.fg }}>{label}</Text>
    </Pressable>
  );

  return (
    <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
      <View style={[s.card, { gap: 10 }]}>
        <Text style={[s.text, { fontWeight: '600' }]}>{p.name}</Text>
        <TextInput
          style={s.input}
          value={name}
          onChangeText={setName}
          placeholder={p.namePlaceholder}
          placeholderTextColor={colors.muted}
          accessibilityLabel={p.name}
          autoComplete="name"
        />
        <Text style={[s.text, { fontWeight: '600' }]}>{p.email}</Text>
        <Text style={s.muted}>{me?.user.email ?? '—'}</Text>
      </View>
      <View style={[s.card, { gap: 10 }]}>
        <Text style={[s.text, { fontWeight: '600' }]}>{p.country}</Text>
        <Text style={s.muted}>{p.countryHelp}</Text>
        <View style={s.row} accessibilityRole="radiogroup">
          {countries.map((c) =>
            choice(c.code === country, t(c.name, appLanguage, c.code), () => {
              setCountry(c.code);
              if (!c.languages.includes(lang)) setLang(c.default_language);
            }),
          )}
        </View>
        <Text style={[s.text, { fontWeight: '600', marginTop: 6 }]}>{p.timeZone}</Text>
        <Text style={s.muted}>{p.timeZoneHelp}</Text>
        <TextInput
          style={s.input}
          value={zone}
          onChangeText={setZone}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel={p.timeZone}
        />
        {phoneZone && phoneZone !== zone && (
          <Button
            kind="secondary"
            icon="locate-outline"
            title={p.usePhoneZone.replace('{zone}', phoneZone)}
            onPress={() => setZone(phoneZone)}
          />
        )}
        <Text style={[s.text, { fontWeight: '600', marginTop: 6 }]}>{p.language}</Text>
        <View style={s.row} accessibilityRole="radiogroup">
          {languages.map((l) => choice(l === lang, LANGUAGE_NAMES[l] ?? l, () => setLang(l)))}
        </View>
      </View>
      {err && <Text style={s.error}>{err}</Text>}
      {msg && <Text style={s.ok}>{msg}</Text>}
      <Button icon="checkmark" title={p.save} busy={busy} onPress={() => void save()} />
    </ScrollView>
  );
}
