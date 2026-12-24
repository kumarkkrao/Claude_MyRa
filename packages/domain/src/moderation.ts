import type { Sql } from '@mera/db';
import { getSetting } from './config.js';

/**
 * Text moderation for what people write for others to read (reviews).
 *
 * The configured list is matched against whole words after undoing the usual disguises: case,
 * accents, look-alike characters (sh1t, $hit, @ss), repeated letters (shiiit) and spaced or
 * dotted letters (s h i t, s.h.i.t). Whole words only, so "Scunthorpe", "class" and "cocktail"
 * pass. A list entry ending in * also matches longer words that start with it; an entry with a
 * space is a phrase.
 */

const LOOK_ALIKE: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '5': 's',
  $: 's',
  '7': 't',
  '+': 't',
  '8': 'b',
  '9': 'g',
};

/**
 * Lower case, no accents, look-alikes undone; anything else that is not a letter becomes a space.
 * A look-alike counts only in a group that also has a real letter (sh1t, $hit, a$$), so "$5 off"
 * and "1990" stay numbers; "!" and "|" count only before a letter, so "great!" stays "great".
 */
function normalize(text: string): string {
  const plain = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return plain
    .split(/([^\p{L}0-9!|@$+]+)/u)
    .map((group) => {
      if (!/\p{L}/u.test(group)) return ' ';
      let out = '';
      for (let i = 0; i < group.length; i++) {
        const ch = group[i]!;
        if (/\p{L}/u.test(ch)) out += ch;
        else if ('!|'.includes(ch)) out += /\p{L}/u.test(group[i + 1] ?? '') ? LOOK_ALIKE[ch] : ' ';
        else out += LOOK_ALIKE[ch] ?? ' ';
      }
      return out;
    })
    .join(' ');
}

/** Words of the text, with runs of single letters ("s h i t") also joined into one word. */
function words(text: string): string[] {
  const tokens = normalize(text).split(/\s+/).filter(Boolean);
  const out = [...tokens];
  let run = '';
  for (const t of [...tokens, '']) {
    if (t.length === 1) run += t;
    else {
      if (run.length >= 3) out.push(run);
      run = '';
    }
  }
  return out;
}

/** A word with long runs of one letter (shiiiit) shortened to one and to two letters: ordinary doubles (shiitake, class) stay. */
const variants = (w: string) => [w, w.replace(/(\p{L})\1{2,}/gu, '$1'), w.replace(/(\p{L})\1{2,}/gu, '$1$1')];

export interface BlockList {
  exact: Set<string>;
  prefixes: string[];
  phrases: string[][];
}

export function compileBlockList(entries: readonly string[]): BlockList {
  const list: BlockList = { exact: new Set(), prefixes: [], phrases: [] };
  for (const raw of entries) {
    const prefix = raw.trim().endsWith('*');
    const parts = normalize(raw.replace(/\*+\s*$/, ''))
      .split(/\s+/)
      .filter(Boolean);
    if (!parts.length) continue;
    if (parts.length > 1) list.phrases.push(parts);
    else if (prefix) list.prefixes.push(parts[0]!);
    else list.exact.add(parts[0]!);
  }
  return list;
}

/** The list entries the text contains (as written in the text's normalized form); empty when clean. */
export function findBlocked(text: string, list: BlockList): string[] {
  if (!text.trim()) return [];
  const found = new Set<string>();
  for (const w of words(text)) {
    const vs = variants(w);
    if (vs.some((v) => list.exact.has(v) || list.prefixes.some((p) => v.startsWith(p)))) found.add(w);
  }
  if (list.phrases.length) {
    const seq = normalize(text).split(/\s+/).filter(Boolean);
    for (const phrase of list.phrases)
      for (let i = 0; i + phrase.length <= seq.length; i++)
        if (phrase.every((p, j) => variants(seq[i + j]!).includes(p))) found.add(phrase.join(' '));
  }
  return [...found];
}

let cache: { key: string; list: BlockList } | null = null;

/** The configured list, compiled once per change of the setting. */
export async function loadBlockList(sql: Sql): Promise<BlockList> {
  const { words: entries } = await getSetting<{ words: string[] }>(sql, 'moderation.blocked_words', {
    words: [],
  });
  const key = JSON.stringify(entries);
  if (cache?.key !== key) cache = { key, list: compileBlockList(entries) };
  return cache.list;
}
