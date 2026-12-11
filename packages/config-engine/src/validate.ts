import { compare, evaluate, isEmpty } from './expression';
import type { CategoryForm, FormField } from './form';
import { t } from './i18n';
import type { ValidationRule } from './types';

export interface FieldError {
  field: string;
  code: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface ValidationResult {
  ok: boolean;
  errors: FieldError[];
  warnings: FieldError[];
  /** Values restricted to known, visible fields (unknown keys are dropped). */
  cleaned: Record<string, unknown>;
}

export interface ValidateOptions {
  language?: string;
  /** Previously stored values: an inactive picklist value already on a record stays valid. */
  previous?: Record<string, unknown>;
  /** Today's date (YYYY-MM-DD) in the user's time zone, for "today" comparisons. */
  today?: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidDate(v: unknown): v is string {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const GENERIC: Record<string, string> = {
  required: 'This field is required',
  type: 'This value has the wrong type',
  picklist: 'Choose one of the listed values',
  date: 'Enter a valid date',
  url: 'Enter a valid web address',
  unit: 'Choose a valid unit',
  too_long: 'This value is too long',
};

/** Check one value against its field's data type. Returns an error code or null. */
export function checkType(field: FormField, value: unknown, previous: unknown): string | null {
  const a = field.attribute;
  switch (a.data_type) {
    case 'text':
    case 'barcode':
      if (typeof value !== 'string') return 'type';
      return value.length > 500 ? 'too_long' : null;
    case 'long_text':
      if (typeof value !== 'string') return 'type';
      return value.length > 10000 ? 'too_long' : null;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'type';
    case 'decimal_unit': {
      if (typeof value !== 'object' || value === null) return 'type';
      const v = value as { value?: unknown; unit?: unknown };
      if (typeof v.value !== 'number' || !Number.isFinite(v.value)) return 'type';
      if (a.units && a.units.length > 0 && (typeof v.unit !== 'string' || !a.units.includes(v.unit)))
        return 'unit';
      return null;
    }
    case 'date':
      return isValidDate(value) ? null : 'date';
    case 'datetime':
      return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? null : 'date';
    case 'boolean':
      return typeof value === 'boolean' ? null : 'type';
    case 'picklist': {
      if (typeof value !== 'string') return 'type';
      return picklistAllows(field, value, previous) ? null : 'picklist';
    }
    case 'multi_picklist': {
      if (!Array.isArray(value) || !value.every((x) => typeof x === 'string')) return 'type';
      const prev = Array.isArray(previous) ? previous : [];
      return value.every((x) => picklistAllows(field, x, prev.includes(x) ? x : undefined))
        ? null
        : 'picklist';
    }
    case 'photo':
    case 'file':
      return typeof value === 'string' && value.length > 0 && value.length < 1024 ? null : 'type';
    case 'url':
      try {
        const u = new URL(String(value));
        return u.protocol === 'https:' || u.protocol === 'http:' ? null : 'url';
      } catch {
        return 'url';
      }
    case 'reference':
      return typeof value === 'string' && UUID_RE.test(value) ? null : 'type';
    default:
      return 'type';
  }
}

function picklistAllows(field: FormField, value: string, previous: unknown): boolean {
  const pv = field.picklist?.values.find((v) => v.key === value);
  if (!pv) return false;
  return pv.is_active || previous === value;
}

/**
 * Validate item values against a category form. The same function runs in the app (for instant
 * feedback) and in the API (authoritative).
 */
export function validateValues(
  form: CategoryForm,
  values: Record<string, unknown>,
  opts: ValidateOptions = {},
): ValidationResult {
  const lang = opts.language ?? 'en';
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const previous = opts.previous ?? {};
  const errors: FieldError[] = [];
  const warnings: FieldError[] = [];
  const cleaned: Record<string, unknown> = {};
  const byKey = new Map(form.fields.map((f) => [f.key, f]));
  const byAttrId = new Map(form.fields.map((f) => [f.attribute.id, f]));

  const push = (e: FieldError) => (e.severity === 'error' ? errors : warnings).push(e);

  // Required-if rules can make fields required.
  const requiredIf = new Set<string>();
  for (const r of form.rules) {
    if (r.rule_type !== 'required_if') continue;
    const target =
      ruleTargetKey(r, byAttrId) ?? (typeof r.params.field === 'string' ? r.params.field : undefined);
    if (target && evaluate(r.params.when, values)) requiredIf.add(target);
  }

  for (const f of form.fields) {
    const visible = evaluate(f.visibilityRule, values);
    if (!visible) continue;
    const v = values[f.key];
    if (isEmpty(v)) {
      if (f.required || requiredIf.has(f.key)) {
        const rule = form.rules.find(
          (r) => r.rule_type === 'required_if' && ruleTargetKey(r, byAttrId) === f.key,
        );
        push({
          field: f.key,
          code: 'required',
          message: rule ? t(rule.message, lang) : GENERIC.required!,
          severity: 'error',
        });
      }
      continue;
    }
    // Inactive fields keep existing data but cannot be newly set.
    if (!f.attribute.is_active && previous[f.key] !== v) {
      push({ field: f.key, code: 'inactive', message: 'This field is no longer used', severity: 'error' });
      continue;
    }
    const code = checkType(f, v, previous[f.key]);
    if (code) {
      push({ field: f.key, code, message: GENERIC[code] ?? GENERIC.type!, severity: 'error' });
      continue;
    }
    cleaned[f.key] = v;
  }

  for (const r of form.rules) {
    if (r.rule_type === 'required_if') continue;
    const res = applyRule(r, cleaned, byAttrId, today);
    if (res) push({ field: res, code: r.rule_type, message: t(r.message, lang), severity: r.severity });
  }

  // Unknown keys are reported (never silently stored).
  for (const k of Object.keys(values)) {
    if (!byKey.has(k) && !isEmpty(values[k])) {
      push({
        field: k,
        code: 'unknown_field',
        message: 'This field is not part of the category',
        severity: 'error',
      });
    }
  }

  return { ok: errors.length === 0, errors, warnings, cleaned };
}

function ruleTargetKey(r: ValidationRule, byAttrId: Map<string, FormField>): string | undefined {
  return r.scope === 'attribute' && r.target_id ? byAttrId.get(r.target_id)?.key : undefined;
}

/** Returns the failing field key, or null if the rule passes or does not apply. */
function applyRule(
  r: ValidationRule,
  values: Record<string, unknown>,
  byAttrId: Map<string, FormField>,
  today: string,
): string | null {
  const p = r.params;
  const target = ruleTargetKey(r, byAttrId) ?? (typeof p.field === 'string' ? p.field : undefined);
  const raw = target ? values[target] : undefined;
  const num = (x: unknown) =>
    typeof x === 'number'
      ? x
      : typeof x === 'object' && x && 'value' in x
        ? Number((x as { value: unknown }).value)
        : NaN;

  switch (r.rule_type) {
    case 'regex': {
      if (!target || isEmpty(raw) || typeof p.pattern !== 'string') return null;
      let re: RegExp;
      try {
        re = new RegExp(p.pattern, typeof p.flags === 'string' ? p.flags.replace(/[^imsu]/g, '') : '');
      } catch {
        return null;
      }
      return re.test(String(raw)) ? null : target;
    }
    case 'min':
    case 'max': {
      if (!target || isEmpty(raw) || typeof p.value !== 'number') return null;
      const n = num(raw);
      if (Number.isNaN(n)) return null;
      return (r.rule_type === 'min' ? n >= p.value : n <= p.value) ? null : target;
    }
    case 'min_length':
    case 'max_length': {
      if (!target || isEmpty(raw) || typeof p.value !== 'number') return null;
      const len = String(raw).length;
      return (r.rule_type === 'min_length' ? len >= p.value : len <= p.value) ? null : target;
    }
    case 'date_after':
    case 'date_before': {
      if (!target || !isValidDate(raw)) return null;
      let bound: unknown = p.value;
      if (bound === 'today') bound = today;
      else if (typeof bound === 'string' && !isValidDate(bound)) bound = values[bound];
      if (!isValidDate(bound)) return null;
      const b = typeof p.offset_days === 'number' ? addDays(bound, p.offset_days) : bound;
      const inclusive = p.inclusive !== false;
      const ok =
        r.rule_type === 'date_after' ? (inclusive ? raw >= b : raw > b) : inclusive ? raw <= b : raw < b;
      return ok ? null : target;
    }
    case 'cross_field_compare': {
      const left = typeof p.left === 'string' ? p.left : undefined;
      const right = typeof p.right === 'string' ? p.right : undefined;
      const op = typeof p.op === 'string' ? p.op : undefined;
      if (!left || !right || !op) return null;
      const a = values[left];
      const b = values[right];
      if (isEmpty(a) || isEmpty(b)) return null;
      const av = typeof a === 'object' ? num(a) : a;
      const bv = typeof b === 'object' ? num(b) : b;
      return compare(av, bv, op) ? null : left;
    }
    default:
      return null;
  }
}
