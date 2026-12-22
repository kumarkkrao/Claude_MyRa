import { cpscRecalls } from './cpsc.js';
import { nhtsaRecalls } from './nhtsa.js';
import { openFdaEnforcement } from './openfda.js';
import { simulator } from './simulator.js';
import type { SourceAdapter } from './types.js';

export const ADAPTERS: Record<string, SourceAdapter> = Object.fromEntries(
  [openFdaEnforcement, cpscRecalls, nhtsaRecalls, simulator].map((a) => [a.key, a]),
);
export * from './types.js';
