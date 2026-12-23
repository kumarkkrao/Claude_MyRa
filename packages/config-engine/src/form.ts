import type {
  AttributeDefinition,
  Category,
  CategoryAttribute,
  ConfigBundle,
  Picklist,
  ProductTextConfig,
  ValidationRule,
} from './types';
import { t } from './i18n';

export interface FormField {
  key: string;
  attribute: AttributeDefinition;
  section: string;
  displayOrder: number;
  required: boolean;
  defaultValue: unknown;
  visibilityRule: unknown;
  showInList: boolean;
  showInFilters: boolean;
  picklist: Picklist | null;
  /** Category the assignment came from (the item's category or an ancestor). */
  fromCategoryId: string;
}

export interface CategoryForm {
  category: Category;
  /** Ancestors first, item's own category last. */
  lineage: Category[];
  fields: FormField[];
  sections: { key: string; fields: FormField[] }[];
  rules: ValidationRule[];
}

/** Section order used for display; unknown sections sort after these, alphabetically. */
export const SECTION_ORDER = ['identity', 'dates', 'purchase', 'details'];

export function categoryLineage(bundle: Pick<ConfigBundle, 'categories'>, categoryId: string): Category[] {
  const byId = new Map(bundle.categories.map((c) => [c.id, c]));
  const out: Category[] = [];
  const seen = new Set<string>();
  let cur = byId.get(categoryId);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  return out;
}

/** Whether products in this category carry a shop barcode (the nearest category that says so decides). */
export function usesBarcode(bundle: Pick<ConfigBundle, 'categories'>, categoryId: string): boolean {
  const set = categoryLineage(bundle, categoryId)
    .reverse()
    .find((c) => c.uses_barcode != null);
  return set?.uses_barcode ?? true;
}

/** The brand and name settings for a category: for each, the nearest category that sets it. */
export function productIdentity(
  bundle: Pick<ConfigBundle, 'categories'>,
  categoryId: string,
): { brand: ProductTextConfig; name: ProductTextConfig } {
  const lineage = categoryLineage(bundle, categoryId).reverse();
  const pick = (k: 'brand' | 'name') =>
    lineage.find((c) => c.product_identity?.[k])?.product_identity?.[k] ?? {};
  return { brand: pick('brand'), name: pick('name') };
}

/**
 * Fill a derive template ("{vehicle_model} {model_year}") from an item's values. Picklist fields give
 * their label. Null when nothing could be filled in.
 */
export function deriveProductText(
  form: Pick<CategoryForm, 'fields'>,
  template: string,
  values: Record<string, unknown>,
  language = 'en',
): string | null {
  const out = template
    .replace(/\{([a-z][a-z0-9_]*)\}/g, (_m, key: string) => {
      const v = values[key];
      if (v === undefined || v === null || v === '') return '';
      const f = form.fields.find((x) => x.key === key);
      const option = f?.picklist?.values.find((o) => o.key === v);
      return option ? t(option.label, language, option.key) : String(v);
    })
    .replace(/\s+/g, ' ')
    .trim();
  return out || null;
}

/**
 * Build the form for a category. Assignments are inherited from ancestors; a child category's
 * assignment for the same attribute overrides its parent's (order, required, section, etc.).
 * Inactive assignments/attributes are dropped unless `includeInactive` (for showing old data read-only).
 */
export function buildCategoryForm(
  bundle: ConfigBundle,
  categoryId: string,
  opts: { includeInactive?: boolean } = {},
): CategoryForm {
  const lineage = categoryLineage(bundle, categoryId);
  const category = lineage[lineage.length - 1];
  if (!category) throw new Error(`Unknown category ${categoryId}`);
  const attrs = new Map(bundle.attributes.map((a) => [a.id, a]));
  const picklists = new Map(bundle.picklists.map((p) => [p.id, p]));

  const chosen = new Map<string, CategoryAttribute>();
  for (const cat of lineage) {
    for (const ca of bundle.category_attributes) {
      if (ca.category_id === cat.id) chosen.set(ca.attribute_id, ca);
    }
  }

  const fields: FormField[] = [];
  for (const ca of chosen.values()) {
    const attribute = attrs.get(ca.attribute_id);
    if (!attribute) continue;
    const active = ca.is_active && attribute.is_active;
    if (!active && !opts.includeInactive) continue;
    fields.push({
      key: attribute.key,
      attribute,
      section: ca.section,
      displayOrder: ca.display_order,
      required: ca.is_required && active,
      defaultValue: ca.default_value ?? null,
      visibilityRule: ca.visibility_rule ?? null,
      showInList: ca.show_in_list,
      showInFilters: ca.show_in_filters,
      picklist: attribute.picklist_id ? (picklists.get(attribute.picklist_id) ?? null) : null,
      fromCategoryId: ca.category_id,
    });
  }

  const sectionRank = (s: string) => {
    const i = SECTION_ORDER.indexOf(s);
    return i === -1 ? SECTION_ORDER.length : i;
  };
  fields.sort(
    (a, b) =>
      sectionRank(a.section) - sectionRank(b.section) ||
      a.section.localeCompare(b.section) ||
      a.displayOrder - b.displayOrder ||
      a.key.localeCompare(b.key),
  );

  const sections: { key: string; fields: FormField[] }[] = [];
  for (const f of fields) {
    const last = sections[sections.length - 1];
    if (last && last.key === f.section) last.fields.push(f);
    else sections.push({ key: f.section, fields: [f] });
  }

  const lineageIds = new Set(lineage.map((c) => c.id));
  const attrIds = new Set(fields.map((f) => f.attribute.id));
  const rules = bundle.validation_rules.filter(
    (r) =>
      r.is_active &&
      (r.scope === 'global' ||
        (r.scope === 'category' && r.target_id !== null && lineageIds.has(r.target_id)) ||
        (r.scope === 'attribute' && r.target_id !== null && attrIds.has(r.target_id))),
  );

  return { category, lineage, fields, sections, rules };
}

/** Default values for a new item, from the category configuration. */
export function defaultValues(form: CategoryForm): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of form.fields)
    if (f.defaultValue !== null && f.defaultValue !== undefined) out[f.key] = f.defaultValue;
  return out;
}
