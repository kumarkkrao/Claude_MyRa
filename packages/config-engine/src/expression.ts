/**
 * A tiny, safe expression language for visibility and required_if rules. Stored as JSON:
 *   {"eq": ["field_key", value]}       {"neq": [...]}       {"in": ["field_key", [v1, v2]]}
 *   {"present": "field_key"}           {"absent": "field_key"}
 *   {"gt"|"gte"|"lt"|"lte": ["field_key", value]}
 *   {"and": [expr, ...]}  {"or": [expr, ...]}  {"not": expr}   true | false
 * Unknown operators evaluate to false, so a bad rule hides a field rather than crashing a form.
 */
export type Expression = boolean | { [op: string]: unknown };

export function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

export function evaluate(expr: unknown, values: Record<string, unknown>): boolean {
  if (expr === null || expr === undefined) return true;
  if (typeof expr === 'boolean') return expr;
  if (typeof expr !== 'object' || Array.isArray(expr)) return false;
  const entries = Object.entries(expr as Record<string, unknown>);
  if (entries.length !== 1) return false;
  const [op, arg] = entries[0]!;
  const pair = (): [unknown, unknown] | null =>
    Array.isArray(arg) && arg.length === 2 && typeof arg[0] === 'string' ? [values[arg[0]], arg[1]] : null;
  switch (op) {
    case 'and':
      return Array.isArray(arg) && arg.every((e) => evaluate(e, values));
    case 'or':
      return Array.isArray(arg) && arg.some((e) => evaluate(e, values));
    case 'not':
      return !evaluate(arg, values);
    case 'present':
      return typeof arg === 'string' && !isEmpty(values[arg]);
    case 'absent':
      return typeof arg === 'string' && isEmpty(values[arg]);
    case 'eq': {
      const p = pair();
      return !!p && p[0] === p[1];
    }
    case 'neq': {
      const p = pair();
      return !!p && p[0] !== p[1];
    }
    case 'in': {
      const p = pair();
      return !!p && Array.isArray(p[1]) && p[1].includes(p[0]);
    }
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const p = pair();
      if (!p || isEmpty(p[0])) return false;
      return compare(p[0], p[1], op);
    }
    default:
      return false;
  }
}

export function compare(a: unknown, b: unknown, op: string): boolean {
  const x = typeof a === 'number' ? a : String(a);
  const y = typeof b === 'number' ? b : String(b);
  if (typeof x !== typeof y) return false;
  switch (op) {
    case '>':
    case 'gt':
      return x > y;
    case '>=':
    case 'gte':
      return x >= y;
    case '<':
    case 'lt':
      return x < y;
    case '<=':
    case 'lte':
      return x <= y;
    case '=':
    case '==':
    case 'eq':
      return x === y;
    case '!=':
    case 'neq':
      return x !== y;
    default:
      return false;
  }
}
