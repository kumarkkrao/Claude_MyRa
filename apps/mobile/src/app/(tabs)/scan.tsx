import { Redirect } from 'expo-router';

/** The Scan tab never shows: tapping it opens /add/scan (see the tabs layout). A deep link lands there too. */
export default function ScanTab() {
  return <Redirect href="/add/scan" />;
}
