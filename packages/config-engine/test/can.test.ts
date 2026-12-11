import { describe, expect, it } from 'vitest';
import { can, compareVersions, evaluateFlag, rolloutBucket } from '../src/index.js';
import { makeBundle } from './fixture';

const ctx = () => {
  const b = makeBundle();
  return { flags: b.feature_flags, plans: b.plans, trial: b.trial };
};
const free = { userId: 'u1', country: 'US', planKey: 'free' };

describe('can()', () => {
  it('denies paid features on Free and allows them on Premium', () => {
    expect(can(free, 'channel.sms', ctx())).toMatchObject({ allowed: false, reason: 'not_in_plan' });
    expect(can({ ...free, planKey: 'premium' }, 'channel.sms', ctx())).toMatchObject({ allowed: true });
  });

  it('feature flags gate by country before plans', () => {
    expect(can({ ...free, planKey: 'premium', country: 'CA' }, 'channel.sms', ctx())).toMatchObject({
      allowed: false,
      reason: 'flag_off',
    });
  });

  it('a disabled flag is a kill switch', () => {
    expect(can({ ...free, planKey: 'premium' }, 'killed', ctx())).toMatchObject({
      allowed: false,
      reason: 'flag_off',
    });
  });

  it('enforces limits with usage counts', () => {
    expect(can(free, 'products.max', ctx(), 24)).toMatchObject({ allowed: true, limit: 25 });
    expect(can(free, 'products.max', ctx(), 25)).toMatchObject({
      allowed: false,
      reason: 'limit_reached',
      limit: 25,
    });
    expect(can({ ...free, planKey: 'premium' }, 'products.max', ctx(), 10_000)).toMatchObject({
      allowed: true,
      limit: null,
    });
  });

  it('the all-features trial grants the trial plan to everyone', () => {
    const c = { ...ctx(), trial: { enabled: true, plan_key: 'premium' } };
    expect(can(free, 'channel.sms', c)).toMatchObject({
      allowed: true,
      viaTrial: true,
      effectivePlan: 'premium',
    });
    expect(can(free, 'products.max', c, 500)).toMatchObject({ allowed: true, limit: null, viaTrial: true });
    // the trial cannot override a flag
    expect(can({ ...free, country: 'CA' }, 'channel.sms', c)).toMatchObject({
      allowed: false,
      reason: 'flag_off',
    });
  });

  it('pure feature flags work without an entitlement row', () => {
    expect(can({ ...free, isTest: true }, 'debug.screen', ctx()).allowed).toBe(true);
    expect(can(free, 'debug.screen', ctx()).allowed).toBe(false);
    expect(can(free, 'nope', ctx())).toMatchObject({ allowed: false, reason: 'unknown_feature' });
  });

  it('percentage rollouts are stable per user', () => {
    const flags = ctx().flags;
    const users = Array.from({ length: 1000 }, (_, i) => `user-${i}`);
    const on = users.filter((u) => evaluateFlag(flags, 'beta.thing', { ...free, userId: u }) === true).length;
    expect(on).toBeGreaterThan(400);
    expect(on).toBeLessThan(600);
    expect(rolloutBucket('beta.thing:user-1')).toBe(rolloutBucket('beta.thing:user-1'));
  });

  it('compares app versions numerically', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('2.0', '2.0.0')).toBe(0);
  });
});
