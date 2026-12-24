import { router } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { CategoryList } from '../../components/CategoryList';
import { s } from '../../components/theme';
import { Tile } from '../../components/ui';
import { strings } from '../../i18n';

/** The Add tab: every way to add an item, quickest first, then the category list. */
export default function AddHub() {
  const a = strings.addHub;
  return (
    <ScrollView contentContainerStyle={s.screen}>
      <Text style={s.muted}>{a.lead}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Tile
          primary
          icon="barcode-outline"
          title={a.scan}
          detail={a.scanDetail}
          onPress={() => router.push('/add/scan')}
        />
        <Tile
          icon="camera-outline"
          title={a.photos}
          detail={a.photosDetail}
          onPress={() => router.push('/add')}
        />
        <Tile
          icon="receipt-outline"
          title={a.receipt}
          detail={a.receiptDetail}
          onPress={() => router.push('/add/receipt')}
        />
        <Tile
          icon="mail-outline"
          title={a.email}
          detail={a.emailDetail}
          onPress={() => router.push('/add/email')}
        />
        <Tile
          icon="link-outline"
          title={a.recall}
          detail={a.recallDetail}
          onPress={() => router.push('/add/recall')}
        />
      </View>
      <Text style={s.section}>{a.categories}</Text>
      <CategoryList onPick={(id) => router.push(`/add/${id}`)} />
    </ScrollView>
  );
}
