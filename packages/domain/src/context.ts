import type { Sql, TxSql } from '@mera/db';
import { randomUUID } from 'node:crypto';

export type ActorType = 'user' | 'staff' | 'partner' | 'system';

export interface Actor {
  type: ActorType;
  id: string | null;
  traceId: string;
}

export const systemActor = (traceId: string = randomUUID()): Actor => ({ type: 'system', id: null, traceId });

/**
 * Run a write in a transaction tagged with the actor, so database audit triggers record who did it.
 * Every write in the system goes through here.
 */
export async function withTx<T>(sql: Sql, actor: Actor, fn: (tx: TxSql) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`select set_config('app.actor_type', ${actor.type}, true),
                    set_config('app.actor_id', ${actor.id ?? ''}, true),
                    set_config('app.trace_id', ${actor.traceId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}
