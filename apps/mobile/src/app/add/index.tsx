import { router } from 'expo-router';
import { ScrollView } from 'react-native';
import { CategoryList } from '../../components/CategoryList';
import { s } from '../../components/theme';

/** Category picker: the tree comes from configuration. */
export default function ChooseCategory() {
  return (
    <ScrollView contentContainerStyle={s.screen}>
      <CategoryList onPick={(id) => router.push(`/add/${id}`)} />
    </ScrollView>
  );
}
