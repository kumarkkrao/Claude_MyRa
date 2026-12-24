import { ScrollView, Text, View } from 'react-native';
import { s } from '../../components/theme';
import { strings } from '../../i18n';

export default function Help() {
  return <Paragraphs lines={strings.help.body} />;
}

export function Paragraphs({ lines }: { lines: readonly string[] }) {
  return (
    <ScrollView contentContainerStyle={s.screen}>
      <View style={[s.card, { gap: 14 }]}>
        {lines.map((l) => (
          <Text key={l} style={[s.text, { lineHeight: 23 }]}>
            {l}
          </Text>
        ))}
      </View>
    </ScrollView>
  );
}
