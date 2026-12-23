import { cpscRecalls } from './cpsc.js';
import { fsisRecalls } from './fsis.js';
import { nhtsaRecalls } from './nhtsa.js';
import { openFdaEnforcement } from './openfda.js';
import { rssFeed } from './rss.js';
import { simulator } from './simulator.js';
import type { SourceAdapter } from './types.js';

export const ADAPTERS: Record<string, SourceAdapter> = Object.fromEntries(
  [openFdaEnforcement, cpscRecalls, nhtsaRecalls, fsisRecalls, rssFeed, simulator].map((a) => [a.key, a]),
);
export * from './types.js';
