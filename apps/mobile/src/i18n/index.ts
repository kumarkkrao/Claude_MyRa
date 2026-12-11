import { getLocales } from 'expo-localization';
import { en, type Strings } from './en';

const catalogs: Record<string, Strings> = { en };

/** Device language, falling back to English. Right-to-left layouts follow the OS setting. */
export const language = getLocales()[0]?.languageCode ?? 'en';
export const strings: Strings = catalogs[language] ?? en;
