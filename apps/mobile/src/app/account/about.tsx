import Constants from 'expo-constants';
import { ScrollView, Text, View } from 'react-native';
import { s } from '../../components/theme';
import { MenuGroup, MenuRow } from '../../components/ui';
import { strings } from '../../i18n';
import { useConfig } from '../../lib/config';
import { API_URL } from '../../lib/env';

export default function About() {
  const { bundle } = useConfig();
  return (
    <ScrollView contentContainerStyle={s.screen}>
      <View style={{ alignItems: 'center', gap: 4, paddingVertical: 16 }}>
        <Text style={[s.h1, { fontSize: 32 }]}>{strings.appName}</Text>
        <Text style={s.muted}>{strings.tagline}</Text>
      </View>
      <MenuGroup>
        <MenuRow
          icon="phone-portrait-outline"
          label={strings.about.version}
          value={Constants.expoConfig?.version ?? '—'}
        />
        <MenuRow icon="options-outline" label={strings.about.config} value={String(bundle?.version ?? '—')} />
        <MenuRow icon="server-outline" label={strings.about.server} value={API_URL} last />
      </MenuGroup>
    </ScrollView>
  );
}
