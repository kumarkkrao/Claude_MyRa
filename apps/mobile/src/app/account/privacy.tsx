import { strings } from '../../i18n';
import { Paragraphs } from './help';

export default function Privacy() {
  return <Paragraphs lines={strings.privacy.body} />;
}
