'use client';
import { getAccessToken } from './session';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8787';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly traceId?: string,
  ) {
    super(message);
  }
}

/** All console reads and writes go through the public /v1 API, never the database. */
export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await getAccessToken();
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (method !== 'GET') headers['idempotency-key'] = crypto.randomUUID();
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      json?.error?.code ?? 'error',
      json?.error?.message ?? res.statusText,
      json?.error?.details,
      json?.trace_id,
    );
  }
  return json as T;
}

export const ENTITY_LABELS: Record<string, string> = {
  categories: 'Categories',
  attributes: 'Fields',
  'category-attributes': 'Category fields',
  picklists: 'Picklists',
  'picklist-values': 'Picklist values',
  'validation-rules': 'Validation rules',
  'feature-flags': 'Feature flags',
  plans: 'Plans and prices',
  entitlements: 'Entitlements',
  'app-settings': 'App settings',
  'notification-templates': 'Notification templates',
  countries: 'Countries',
  'recall-sources': 'Recall sources',
};

/** Primary key used in URLs for each entity (composite keys joined with ":"). */
export const ENTITY_PK: Record<string, string[]> = {
  countries: ['code'],
  'category-attributes': ['category_id', 'attribute_id'],
  'feature-flags': ['key'],
  entitlements: ['plan_id', 'feature_key'],
  'app-settings': ['key'],
};

export function rowId(entity: string, row: Record<string, unknown>): string {
  return (ENTITY_PK[entity] ?? ['id']).map((k) => String(row[k])).join(':');
}

/** Starting JSON for "New row" so admins see the expected shape. */
export const ENTITY_TEMPLATES: Record<string, object> = {
  categories: {
    key: 'parent.child',
    name: { en: 'Name' },
    parent_id: null,
    expiry_date_types: ['expiry'],
    default_reminder_offsets: { expiry: [7, 1] },
  },
  attributes: { key: 'field_key', label: { en: 'Label' }, data_type: 'text', is_matching_key: false },
  'category-attributes': {
    category_id: '',
    attribute_id: '',
    section: 'details',
    display_order: 10,
    is_required: false,
  },
  picklists: { key: 'list_key', name: { en: 'Name' } },
  'picklist-values': { picklist_id: '', key: 'value_key', label: { en: 'Label' }, sort_order: 10 },
  'validation-rules': {
    scope: 'attribute',
    target_id: '',
    rule_type: 'regex',
    params: { pattern: '^.+$' },
    message: { en: 'Message' },
  },
  'feature-flags': {
    key: 'feature.key',
    is_enabled: true,
    default_value: false,
    rules: [{ countries: ['US'], value: true }],
  },
  plans: { key: 'plan_key', name: { en: 'Name' }, trial_days: 14, prices: [] },
  entitlements: { plan_id: '', feature_key: 'feature.key', value: true },
  'app-settings': { key: 'setting.key', value: null, description: '' },
  'notification-templates': {
    event_type: 'recall.exact',
    channel: 'push',
    language: 'en',
    body: 'Text with {{product_name}}',
    variables: ['product_name'],
  },
  countries: {
    code: 'XX',
    name: { en: 'Country' },
    languages: ['en'],
    default_language: 'en',
    default_time_zone: 'UTC',
    date_format: 'DD/MM/YYYY',
    currency: 'USD',
  },
  'recall-sources': {
    key: 'cc.source',
    adapter_key: 'adapter',
    name: 'Name',
    countries: ['US'],
    trust_level: 'official',
    is_enabled: false,
  },
};
