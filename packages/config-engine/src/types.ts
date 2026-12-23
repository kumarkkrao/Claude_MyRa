import { z } from 'zod';

/** Localized text: {"en": "...", "es": "..."} */
export const I18n = z.record(z.string(), z.string());
export type I18n = z.infer<typeof I18n>;

export const DATA_TYPES = [
  'text',
  'long_text',
  'number',
  'decimal_unit',
  'date',
  'datetime',
  'boolean',
  'picklist',
  'multi_picklist',
  'barcode',
  'photo',
  'file',
  'url',
  'reference',
] as const;
export const DataType = z.enum(DATA_TYPES);
export type DataType = z.infer<typeof DataType>;

export const DATE_TYPES = [
  'expiry',
  'best_before',
  'opened_shelf_life',
  'warranty_end',
  'service_due',
] as const;

export const Country = z.object({
  code: z.string(),
  name: I18n,
  is_enabled: z.boolean(),
  languages: z.array(z.string()),
  default_language: z.string(),
  default_time_zone: z.string(),
  date_format: z.string(),
  currency: z.string(),
  sms_available: z.boolean(),
});
export type Country = z.infer<typeof Country>;

/** How one of the product's own words (brand or name) is asked for in a category. */
export const ProductTextConfig = z.object({
  label: I18n.optional(),
  placeholder: I18n.optional(),
  /**
   * Built from the item's own fields instead of typed, e.g. "{vehicle_model} {model_year}". A picklist
   * field gives its label. The box is not shown.
   */
  derive: z.string().max(200).optional(),
});
export type ProductTextConfig = z.infer<typeof ProductTextConfig>;

/** The product's brand and name for a category; null = as the parent category. */
export const ProductIdentity = z.object({
  brand: ProductTextConfig.optional(),
  name: ProductTextConfig.optional(),
});
export type ProductIdentity = z.infer<typeof ProductIdentity>;

export const Category = z.object({
  id: z.string(),
  parent_id: z.string().nullable(),
  key: z.string(),
  name: I18n,
  icon: z.string().nullable(),
  sort_order: z.number(),
  expiry_date_types: z.array(z.string()),
  default_reminder_offsets: z.record(z.string(), z.array(z.number())),
  typical_shelf_life_days: z.number().nullable(),
  opened_shelf_life_days: z.number().nullable(),
  countries: z.array(z.string()).nullable(),
  /** Products carry a shop barcode; null = as the parent category (true at the top). */
  uses_barcode: z.boolean().nullable().optional(),
  /** Labels for the product's brand and name, or how they are built from fields (cars). */
  product_identity: ProductIdentity.nullable().optional(),
  is_active: z.boolean(),
});
export type Category = z.infer<typeof Category>;

export const AttributeDefinition = z.object({
  id: z.string(),
  key: z.string(),
  label: I18n,
  help_text: I18n.nullable(),
  /** Where to find the value on the product and what it looks like (behind an info icon). */
  find_guide: I18n.nullable().optional(),
  data_type: DataType,
  units: z.array(z.string()).nullable(),
  picklist_id: z.string().nullable(),
  reference_entity: z.string().nullable(),
  is_matching_key: z.boolean(),
  matching_identifier_type: z.string().nullable(),
  storage_column: z.string().nullable(),
  is_system: z.boolean(),
  is_active: z.boolean(),
});
export type AttributeDefinition = z.infer<typeof AttributeDefinition>;

export const CategoryAttribute = z.object({
  category_id: z.string(),
  attribute_id: z.string(),
  section: z.string(),
  display_order: z.number(),
  is_required: z.boolean(),
  default_value: z.unknown().nullable(),
  visibility_rule: z.unknown().nullable(),
  show_in_list: z.boolean(),
  show_in_filters: z.boolean(),
  is_active: z.boolean(),
});
export type CategoryAttribute = z.infer<typeof CategoryAttribute>;

export const PicklistValue = z.object({
  id: z.string(),
  key: z.string(),
  label: I18n,
  sort_order: z.number(),
  is_active: z.boolean(),
});
export type PicklistValue = z.infer<typeof PicklistValue>;

export const Picklist = z.object({
  id: z.string(),
  key: z.string(),
  name: I18n,
  is_active: z.boolean(),
  values: z.array(PicklistValue),
});
export type Picklist = z.infer<typeof Picklist>;

export const RULE_TYPES = [
  'regex',
  'min',
  'max',
  'min_length',
  'max_length',
  'date_after',
  'date_before',
  'cross_field_compare',
  'required_if',
] as const;
export const ValidationRule = z.object({
  id: z.string(),
  scope: z.enum(['attribute', 'category', 'global']),
  target_id: z.string().nullable(),
  rule_type: z.enum(RULE_TYPES),
  params: z.record(z.string(), z.unknown()),
  message: I18n,
  severity: z.enum(['error', 'warning']),
  is_active: z.boolean(),
});
export type ValidationRule = z.infer<typeof ValidationRule>;

export const FlagRule = z.object({
  countries: z.array(z.string()).optional(),
  plans: z.array(z.string()).optional(),
  min_app_version: z.string().optional(),
  max_app_version: z.string().optional(),
  user_ids: z.array(z.string()).optional(),
  test_users: z.boolean().optional(),
  percentage: z.number().min(0).max(100).optional(),
  value: z.unknown(),
});
export type FlagRule = z.infer<typeof FlagRule>;

export const FeatureFlag = z.object({
  key: z.string(),
  is_enabled: z.boolean(),
  default_value: z.unknown(),
  rules: z.array(FlagRule),
});
export type FeatureFlag = z.infer<typeof FeatureFlag>;

export const EntitlementValue = z.union([
  z.boolean(),
  z.object({ limit: z.number().int().nonnegative().nullable() }),
]);
export type EntitlementValue = z.infer<typeof EntitlementValue>;

export const PlanPrice = z.object({
  store: z.enum(['app_store', 'play_store', 'stripe']),
  period: z.enum(['monthly', 'annual']),
  amount: z.number().nonnegative(),
  currency: z.string(),
  country: z.string().optional(),
  store_product_id: z.string().nullable().optional(),
});

export const Plan = z.object({
  id: z.string(),
  key: z.string(),
  name: I18n,
  description: I18n.nullable(),
  is_default: z.boolean(),
  sort_order: z.number(),
  trial_days: z.number(),
  prices: z.array(PlanPrice),
  is_active: z.boolean(),
  entitlements: z.record(z.string(), EntitlementValue),
});
export type Plan = z.infer<typeof Plan>;

export const TrialSetting = z.object({ enabled: z.boolean(), plan_key: z.string() });
export type TrialSetting = z.infer<typeof TrialSetting>;

export const ConfigBundle = z.object({
  version: z.number(),
  country: z.string(),
  language: z.string(),
  countries: z.array(Country),
  categories: z.array(Category),
  attributes: z.array(AttributeDefinition),
  category_attributes: z.array(CategoryAttribute),
  picklists: z.array(Picklist),
  validation_rules: z.array(ValidationRule),
  feature_flags: z.array(FeatureFlag),
  plans: z.array(Plan),
  trial: TrialSetting.nullable(),
  settings: z.record(z.string(), z.unknown()),
});
export type ConfigBundle = z.infer<typeof ConfigBundle>;
