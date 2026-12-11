import type { EntitlementValue, FeatureFlag, FlagRule, Plan, TrialSetting } from './types';

export interface Subject {
  userId: string;
  country: string;
  /** The household's plan key from its subscription (or the default plan). */
  planKey: string;
  appVersion?: string | undefined;
  isTest?: boolean | undefined;
}

export interface EntitlementContext {
  flags: FeatureFlag[];
  plans: Plan[];
  trial?: TrialSetting | null;
}

export type CanReason = 'ok' | 'flag_off' | 'not_in_plan' | 'limit_reached' | 'unknown_feature';

export interface CanResult {
  allowed: boolean;
  reason: CanReason;
  /** For limit entitlements: the limit (null = unlimited). */
  limit?: number | null;
  /** The plan whose entitlements were used (trial plan while the all-features trial is on). */
  effectivePlan: string;
  /** True when access comes only from the all-features trial. */
  viaTrial: boolean;
}

/** FNV-1a 32-bit hash → 0..99 bucket, stable across platforms. */
export function rolloutBucket(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % 100;
}

/** Compare dotted versions numerically: -1, 0 or 1. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

function ruleMatches(rule: FlagRule, flagKey: string, s: Subject): boolean {
  if (rule.countries && !rule.countries.includes(s.country)) return false;
  if (rule.plans && !rule.plans.includes(s.planKey)) return false;
  if (rule.user_ids && !rule.user_ids.includes(s.userId)) return false;
  if (rule.test_users !== undefined && rule.test_users !== !!s.isTest) return false;
  if (rule.min_app_version && (!s.appVersion || compareVersions(s.appVersion, rule.min_app_version) < 0))
    return false;
  if (rule.max_app_version && (!s.appVersion || compareVersions(s.appVersion, rule.max_app_version) > 0))
    return false;
  if (rule.percentage !== undefined && rolloutBucket(`${flagKey}:${s.userId}`) >= rule.percentage)
    return false;
  return true;
}

/** Evaluate a feature flag for a subject. Returns undefined when no flag exists for the key. */
export function evaluateFlag(flags: FeatureFlag[], key: string, s: Subject): unknown {
  const flag = flags.find((f) => f.key === key);
  if (!flag) return undefined;
  if (!flag.is_enabled) return false;
  for (const rule of flag.rules) if (ruleMatches(rule, key, s)) return rule.value;
  return flag.default_value;
}

function entitlementOf(plans: Plan[], planKey: string, feature: string): EntitlementValue | undefined {
  return plans.find((p) => p.key === planKey)?.entitlements[feature];
}

function grants(
  v: EntitlementValue | undefined,
  usage?: number,
): { allowed: boolean; limit?: number | null } {
  if (v === undefined) return { allowed: false };
  if (typeof v === 'boolean') return { allowed: v };
  if (v.limit === null) return { allowed: true, limit: null };
  return { allowed: usage === undefined ? v.limit > 0 : usage < v.limit, limit: v.limit };
}

/**
 * The single feature check used by backend and app: can(subject, "channel.sms", ctx).
 * Order: feature flag (kill switch / rollout) → plan entitlement (with the all-features trial) → limit.
 * Pass `usage` for limit entitlements, e.g. the household's current active item count.
 * The backend is always the authority; the app uses this only to shape the UI.
 */
export function can(subject: Subject, feature: string, ctx: EntitlementContext, usage?: number): CanResult {
  const flagValue = evaluateFlag(ctx.flags, feature, subject);
  const trialOn = !!ctx.trial?.enabled && ctx.plans.some((p) => p.key === ctx.trial!.plan_key);
  const base = { effectivePlan: subject.planKey, viaTrial: false };

  if (flagValue !== undefined && !flagValue) return { allowed: false, reason: 'flag_off', ...base };

  const own = entitlementOf(ctx.plans, subject.planKey, feature);
  const trial = trialOn ? entitlementOf(ctx.plans, ctx.trial!.plan_key, feature) : undefined;

  if (own === undefined && trial === undefined) {
    // A pure feature flag with no entitlement row.
    if (flagValue !== undefined) return { allowed: true, reason: 'ok', ...base };
    return { allowed: false, reason: 'unknown_feature', ...base };
  }

  const ownResult = grants(own, usage);
  if (ownResult.allowed) return { allowed: true, reason: 'ok', limit: ownResult.limit, ...base };
  if (trial !== undefined) {
    const trialResult = grants(trial, usage);
    if (trialResult.allowed) {
      return {
        allowed: true,
        reason: 'ok',
        limit: trialResult.limit,
        effectivePlan: ctx.trial!.plan_key,
        viaTrial: true,
      };
    }
  }
  const limited = ownResult.limit !== undefined && ownResult.limit !== null;
  return {
    allowed: false,
    reason: limited ? 'limit_reached' : 'not_in_plan',
    limit: ownResult.limit,
    ...base,
  };
}
