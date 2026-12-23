import {
  DATA_TYPES,
  EntitlementValue,
  FlagRule,
  I18n,
  PlanPrice,
  ProductIdentity,
  RULE_TYPES,
} from '@mera/config-engine';
import type { Sql } from '@mera/db';
import { CronExpressionParser } from 'cron-parser';
import { z } from 'zod';
import { type Actor, withTx } from './context.js';
import { DomainError } from './errors.js';

/**
 * Admin-editable configuration entities. Each maps to one table. There are no delete operations:
 * rows are deactivated (is_active=false) so records that use them keep their history.
 * `immutable` columns can be set on create but never changed (keys, data types).
 */
interface EntityDef {
  table: string;
  pk: string[];
  create: z.ZodObject;
  immutable: string[];
  /** Kept up to date by the system (the worker, deployments): ignored when the console sends them back. */
  system?: string[];
  jsonb: string[];
  orderBy: string;
}

const key = z.string().regex(/^[a-z][a-z0-9_.]*$/, 'lower-case letters, digits, "_" and "."');
const uuid = z.uuid();
const cron = z.string().refine((v) => {
  try {
    CronExpressionParser.parse(v);
    return true;
  } catch {
    return false;
  }
}, 'invalid cron expression');
const timeZone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'invalid IANA time zone');

export const CONFIG_ENTITIES = {
  countries: {
    table: 'country_config',
    pk: ['code'],
    immutable: ['code'],
    jsonb: ['name', 'sms_sender_config'],
    orderBy: 'code',
    create: z.object({
      code: z.string().regex(/^[A-Z]{2}$/),
      name: I18n,
      is_enabled: z.boolean().default(false),
      languages: z.array(z.string()).min(1),
      default_language: z.string(),
      default_time_zone: timeZone,
      date_format: z.string(),
      currency: z.string().length(3),
      sms_available: z.boolean().default(false),
      sms_sender_config: z.record(z.string(), z.unknown()).default({}),
      member_codes: z.array(z.string()).nullable().optional(),
      legal_disclaimer_template_key: z.string().nullable().optional(),
    }),
  },
  categories: {
    table: 'category',
    pk: ['id'],
    immutable: ['id', 'key'],
    jsonb: ['name', 'default_reminder_offsets', 'product_identity'],
    orderBy: 'sort_order, key',
    create: z.object({
      parent_id: uuid.nullable().optional(),
      key,
      name: I18n,
      icon: z.string().nullable().optional(),
      sort_order: z.number().int().default(0),
      expiry_date_types: z
        .array(z.enum(['expiry', 'best_before', 'opened_shelf_life', 'warranty_end', 'service_due']))
        .default([]),
      default_reminder_offsets: z.record(z.string(), z.array(z.number().int().min(0))).default({}),
      typical_shelf_life_days: z.number().int().positive().nullable().optional(),
      opened_shelf_life_days: z.number().int().positive().nullable().optional(),
      countries: z.array(z.string()).nullable().optional(),
      uses_barcode: z.boolean().nullable().optional(),
      product_identity: ProductIdentity.nullable().optional(),
      is_active: z.boolean().default(true),
    }),
  },
  attributes: {
    table: 'attribute_definition',
    pk: ['id'],
    immutable: ['id', 'key', 'data_type', 'storage_column', 'is_system'],
    jsonb: ['label', 'help_text', 'find_guide'],
    orderBy: 'key',
    create: z.object({
      key: z.string().regex(/^[a-z][a-z0-9_]*$/),
      label: I18n,
      help_text: I18n.nullable().optional(),
      find_guide: I18n.nullable().optional(),
      data_type: z.enum(DATA_TYPES),
      units: z.array(z.string()).nullable().optional(),
      picklist_id: uuid.nullable().optional(),
      reference_entity: z.string().nullable().optional(),
      is_matching_key: z.boolean().default(false),
      matching_identifier_type: z.string().nullable().optional(),
      is_active: z.boolean().default(true),
    }),
  },
  'category-attributes': {
    table: 'category_attribute',
    pk: ['category_id', 'attribute_id'],
    immutable: ['category_id', 'attribute_id'],
    jsonb: ['default_value', 'visibility_rule'],
    orderBy: 'category_id, section, display_order',
    create: z.object({
      category_id: uuid,
      attribute_id: uuid,
      section: z.string().default('details'),
      display_order: z.number().int().default(0),
      is_required: z.boolean().default(false),
      default_value: z.unknown().optional(),
      visibility_rule: z.unknown().optional(),
      show_in_list: z.boolean().default(false),
      show_in_filters: z.boolean().default(false),
      is_active: z.boolean().default(true),
    }),
  },
  picklists: {
    table: 'picklist',
    pk: ['id'],
    immutable: ['id', 'key'],
    jsonb: ['name'],
    orderBy: 'key',
    create: z.object({ key, name: I18n, is_active: z.boolean().default(true) }),
  },
  'picklist-values': {
    table: 'picklist_value',
    pk: ['id'],
    immutable: ['id', 'picklist_id', 'key'],
    jsonb: ['label'],
    orderBy: 'picklist_id, sort_order',
    create: z.object({
      picklist_id: uuid,
      key: z.string().regex(/^[a-z0-9][a-z0-9_.-]*$/),
      label: I18n,
      sort_order: z.number().int().default(0),
      is_active: z.boolean().default(true),
    }),
  },
  'validation-rules': {
    table: 'validation_rule',
    pk: ['id'],
    immutable: ['id'],
    jsonb: ['params', 'message'],
    orderBy: 'scope, created_at',
    create: z.object({
      scope: z.enum(['attribute', 'category', 'global']),
      target_id: uuid.nullable().optional(),
      rule_type: z.enum(RULE_TYPES),
      params: z.record(z.string(), z.unknown()),
      message: I18n,
      severity: z.enum(['error', 'warning']).default('error'),
      is_active: z.boolean().default(true),
    }),
  },
  'feature-flags': {
    table: 'feature_flag',
    pk: ['key'],
    immutable: ['key'],
    jsonb: ['default_value', 'rules'],
    orderBy: 'key',
    create: z.object({
      key,
      description: z.string().nullable().optional(),
      is_enabled: z.boolean().default(true),
      default_value: z.unknown().default(true),
      rules: z.array(FlagRule).default([]),
    }),
  },
  plans: {
    table: 'plan',
    pk: ['id'],
    immutable: ['id', 'key'],
    jsonb: ['name', 'description', 'prices'],
    orderBy: 'sort_order',
    create: z.object({
      key: z.string().regex(/^[a-z][a-z0-9_]*$/),
      name: I18n,
      description: I18n.nullable().optional(),
      is_default: z.boolean().default(false),
      sort_order: z.number().int().default(0),
      trial_days: z.number().int().min(0).default(0),
      prices: z.array(PlanPrice).default([]),
      is_active: z.boolean().default(true),
    }),
  },
  entitlements: {
    table: 'entitlement',
    pk: ['plan_id', 'feature_key'],
    immutable: ['plan_id', 'feature_key'],
    jsonb: ['value'],
    orderBy: 'plan_id, feature_key',
    create: z.object({ plan_id: uuid, feature_key: key, value: EntitlementValue }),
  },
  'app-settings': {
    table: 'app_setting',
    pk: ['key'],
    immutable: ['key'],
    jsonb: ['value', 'value_schema'],
    orderBy: 'key',
    create: z.object({
      key,
      value: z.unknown(),
      value_schema: z.unknown().optional(),
      description: z.string().nullable().optional(),
      is_public: z.boolean().default(false),
    }),
  },
  'notification-templates': {
    table: 'notification_template',
    pk: ['id'],
    immutable: ['id', 'event_type', 'channel', 'language', 'country'],
    system: ['version'],
    jsonb: [],
    orderBy: 'event_type, channel, language',
    create: z.object({
      event_type: z.string().min(1),
      channel: z.enum(['inapp', 'push', 'email', 'sms']),
      language: z.string().default('en'),
      country: z.string().nullable().optional(),
      subject: z.string().nullable().optional(),
      body: z.string().min(1),
      body_html: z.string().nullable().optional(),
      variables: z.array(z.string()).default([]),
      is_active: z.boolean().default(true),
    }),
  },
  'recall-sources': {
    table: 'recall_source',
    pk: ['id'],
    immutable: ['id', 'key', 'adapter_key', 'is_test'],
    system: ['secret_ref', 'last_run_at', 'last_success_at', 'consecutive_errors', 'partner_org_id'],
    jsonb: ['config'],
    orderBy: 'key',
    create: z.object({
      key: z.string().regex(/^[a-z][a-z0-9_.-]*$/),
      adapter_key: z.string(),
      name: z.string(),
      countries: z.array(z.string()).min(1),
      category_keys: z.array(z.string()).nullable().optional(),
      trust_level: z.enum(['official', 'verified_manufacturer', 'unverified', 'community']),
      is_enabled: z.boolean().default(false),
      schedule_cron: cron.nullable().optional(),
      schedule_tz: timeZone.nullable().optional(),
      processing_mode: z.enum(['scheduled', 'immediate']).default('scheduled'),
      config: z.record(z.string(), z.unknown()).default({}),
      expected_max_quiet_hours: z.number().int().positive().default(168),
    }),
  },
} satisfies Record<string, EntityDef>;

export type ConfigEntity = keyof typeof CONFIG_ENTITIES;
export const CONFIG_ENTITY_NAMES = Object.keys(CONFIG_ENTITIES) as ConfigEntity[];

export const STAFF_ROLES = ['super_admin', 'config_admin', 'moderator', 'support', 'read_only'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
const CONFIG_WRITERS: StaffRole[] = ['super_admin', 'config_admin'];

export function canWriteConfig(roles: readonly string[]): boolean {
  return roles.some((r) => (CONFIG_WRITERS as string[]).includes(r));
}

function def(entity: string): EntityDef {
  const d = (CONFIG_ENTITIES as Record<string, EntityDef>)[entity];
  if (!d) throw new DomainError('not_found', `Unknown configuration entity "${entity}"`);
  return d;
}

/** Extra checks for specific app settings: cron and time-zone values must be valid. */
function checkSetting(key: string, value: unknown): void {
  if (key.endsWith('.cron')) {
    const r = cron.safeParse(value);
    if (!r.success) throw new DomainError('validation_failed', `${key} must be a valid cron expression`);
  }
  if (key.endsWith('.tz')) {
    const r = timeZone.safeParse(value);
    if (!r.success) throw new DomainError('validation_failed', `${key} must be an IANA time zone`);
  }
}

function parseOrThrow<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw new DomainError('validation_failed', 'Invalid input', z.flattenError(r.error));
  return r.data;
}

function pkFromString(d: EntityDef, id: string): Record<string, string> {
  const parts = d.pk.length === 1 ? [id] : id.split(':');
  if (parts.length !== d.pk.length)
    throw new DomainError('validation_failed', `Expected id as ${d.pk.join(':')}`);
  return Object.fromEntries(d.pk.map((k, i) => [k, parts[i]!]));
}

function prepare(sql: Sql, d: EntityDef, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    out[k] = d.jsonb.includes(k) && v !== null ? sql.json(v as never) : v;
  }
  return out;
}

export interface ListOptions {
  limit?: number;
  offset?: number;
  /** Simple equality filters on columns, e.g. {picklist_id: "..."} */
  filter?: Record<string, string>;
}

export async function listConfig(
  sql: Sql,
  entity: string,
  opts: ListOptions = {},
): Promise<Record<string, unknown>[]> {
  const d = def(entity);
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 1000);
  const offset = Math.max(opts.offset ?? 0, 0);
  const cols = Object.keys(opts.filter ?? {}).filter((c) => /^[a-z_]+$/.test(c));
  const where = cols.length
    ? sql`where ${cols.map((c, i) => sql`${i ? sql`and` : sql``} ${sql(c)}::text = ${opts.filter![c]!}`)}`
    : sql``;
  return sql`
    select * from ${sql('public.' + d.table)} ${where}
    order by ${sql.unsafe(d.orderBy)} limit ${limit} offset ${offset}`;
}

export async function getConfig(sql: Sql, entity: string, id: string): Promise<Record<string, unknown>> {
  const d = def(entity);
  const pk = pkFromString(d, id);
  const rows = await sql`select * from ${sql('public.' + d.table)}
    where ${d.pk.map((k, i) => sql`${i ? sql`and` : sql``} ${sql(k)}::text = ${pk[k]!}`)}`;
  if (!rows[0]) throw new DomainError('not_found', `${entity} ${id} not found`);
  return rows[0];
}

export async function createConfig(
  sql: Sql,
  actor: Actor,
  entity: string,
  input: unknown,
): Promise<Record<string, unknown>> {
  const d = def(entity);
  const data = parseOrThrow(d.create, input) as Record<string, unknown>;
  if (entity === 'app-settings') checkSetting(String(data.key), data.value);
  const row = prepare(sql, d, data);
  return withTx(sql, actor, async (tx) => {
    try {
      const [created] = await tx`insert into ${tx('public.' + d.table)} ${tx(row)} returning *`;
      return created!;
    } catch (e) {
      throw mapPgError(e);
    }
  });
}

export async function updateConfig(
  sql: Sql,
  actor: Actor,
  entity: string,
  id: string,
  input: unknown,
): Promise<Record<string, unknown>> {
  const d = def(entity);
  const pk = pkFromString(d, id);
  if (typeof input !== 'object' || input === null)
    throw new DomainError('validation_failed', 'Body must be an object');
  // The console sends the whole row back; locked fields are fine as long as they are unchanged.
  const body = { ...(input as Record<string, unknown>) };
  for (const k of ['created_at', 'updated_at', ...((d as EntityDef).system ?? [])]) delete body[k];
  const locked = Object.keys(body).filter((k) => d.immutable.includes(k));
  if (locked.length) {
    const [current] = await sql<Record<string, unknown>[]>`select * from ${sql('public.' + d.table)}
      where ${d.pk.map((k, i) => sql`${i ? sql`and` : sql``} ${sql(k)}::text = ${pk[k]!}`)}`;
    if (!current) throw new DomainError('not_found', `${entity} ${id} not found`);
    const changed = locked.filter((k) => JSON.stringify(body[k]) !== JSON.stringify(current[k]));
    if (changed.length)
      throw new DomainError('validation_failed', `These fields cannot be changed: ${changed.join(', ')}`);
    for (const k of locked) delete body[k];
  }
  input = body;
  const touched = Object.keys(body);
  const data = parseOrThrow(d.create.partial().strict(), input) as Record<string, unknown>;
  // Defaults from the create schema must not leak into a partial update.
  for (const k of Object.keys(data)) if (!touched.includes(k)) delete data[k];
  if (Object.keys(data).length === 0) throw new DomainError('validation_failed', 'Nothing to update');
  if (entity === 'app-settings' && 'value' in data) checkSetting(pk.key!, data.value);
  const row = prepare(sql, d, data);
  return withTx(sql, actor, async (tx) => {
    try {
      const [updated] = await tx`update ${tx('public.' + d.table)} set ${tx(row)}
        where ${d.pk.map((k, i) => tx`${i ? tx`and` : tx``} ${tx(k)}::text = ${pk[k]!}`)} returning *`;
      if (!updated) throw new DomainError('not_found', `${entity} ${id} not found`);
      return updated;
    } catch (e) {
      throw mapPgError(e);
    }
  });
}

function mapPgError(e: unknown): unknown {
  if (e instanceof DomainError) return e;
  const err = e as { code?: string; message?: string; detail?: string };
  if (err.code === '23505')
    return new DomainError('conflict', 'A row with this key already exists', err.detail);
  if (err.code === '23503')
    return new DomainError('validation_failed', 'A referenced row does not exist', err.detail);
  if (err.code === '23514' || err.code === '22P02' || err.code === '23502') {
    return new DomainError('validation_failed', err.message ?? 'Invalid value', err.detail);
  }
  return e;
}

export async function listAuditLog(
  sql: Sql,
  opts: { entityType?: string; entityId?: string; limit?: number; before?: string } = {},
): Promise<Record<string, unknown>[]> {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  return sql`
    select * from public.audit_log
     where (${opts.entityType ?? null}::text is null or entity_type = ${opts.entityType ?? null})
       and (${opts.entityId ?? null}::text is null or entity_id = ${opts.entityId ?? null})
       and (${opts.before ?? null}::timestamptz is null or at < ${opts.before ?? null})
     order by at desc limit ${limit}`;
}
