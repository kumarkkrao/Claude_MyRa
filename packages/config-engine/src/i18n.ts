import type { I18n } from './types';

/** Pick the best translation: exact language, base language, English, then any value. */
export function t(text: I18n | null | undefined, language: string, fallback = ''): string {
  if (!text) return fallback;
  const base = language.split('-')[0] ?? language;
  return text[language] ?? text[base] ?? text.en ?? Object.values(text)[0] ?? fallback;
}
