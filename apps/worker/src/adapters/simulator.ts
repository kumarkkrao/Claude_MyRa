import { NormalizedRecall } from '@mera/domain';
import type { SourceAdapter } from './types.js';

/**
 * Test harness: the recall to "publish" comes in the run's payload (from the console's Simulate
 * page). It is stored like any other recall but marked as a test, so it only reaches test accounts.
 */
export const simulator: SourceAdapter = {
  key: 'simulator',
  async fetchRecords(ctx) {
    const recall = ctx.payload.recall as NormalizedRecall | undefined;
    if (!recall) return [];
    return [{ id: recall.sourceReference, payload: recall }];
  },
  normalize(record) {
    return NormalizedRecall.parse(record.payload);
  },
};
