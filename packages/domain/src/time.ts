/**
 * Household time. Reminders are due by the household's local date. Test households can move
 * their clock forward (household.clock_offset_seconds, test harness) to trigger reminders now.
 */
export interface HouseholdClock {
  time_zone: string;
  is_test: boolean;
  clock_offset_seconds: number | string;
}

export function householdNow(h: HouseholdClock, now: Date = new Date()): Date {
  const offset = h.is_test ? Number(h.clock_offset_seconds) || 0 : 0;
  return new Date(now.getTime() + offset * 1000);
}

/** yyyy-mm-dd in a time zone. */
export function localDate(timeZone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function householdToday(h: HouseholdClock, now: Date = new Date()): string {
  return localDate(h.time_zone, householdNow(h, now));
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
