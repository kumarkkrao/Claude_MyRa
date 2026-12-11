import { describe, expect, it } from 'vitest';
import { buildCategoryForm, defaultValues, t } from '../src/index.js';
import { makeBundle } from './fixture';

describe('buildCategoryForm', () => {
  it('inherits parent fields and lets the child override them', () => {
    const form = buildCategoryForm(makeBundle(), 'dairy');
    const keys = form.fields.map((f) => f.key);
    expect(keys).toContain('lot_number'); // from parent
    expect(keys).not.toContain('old_field'); // inactive
    const loc = form.fields.find((f) => f.key === 'storage_location')!;
    expect(loc.defaultValue).toBe('fridge'); // child override
    expect(form.fields.find((f) => f.key === 'expiry_date')!.required).toBe(true);
    expect(form.lineage.map((c) => c.key)).toEqual(['food', 'food.dairy']);
  });

  it('orders sections identity, dates, purchase, details', () => {
    const form = buildCategoryForm(makeBundle(), 'dairy');
    expect(form.sections.map((s) => s.key)).toEqual(['identity', 'dates', 'purchase', 'details']);
  });

  it('parent category does not see child fields', () => {
    const form = buildCategoryForm(makeBundle(), 'food');
    expect(form.fields.find((f) => f.key === 'expiry_date')!.required).toBe(false);
    expect(defaultValues(form)).toEqual({ storage_location: 'pantry' });
  });

  it('includes inactive fields read-only when asked', () => {
    const form = buildCategoryForm(makeBundle(), 'dairy', { includeInactive: true });
    const old = form.fields.find((f) => f.key === 'old_field')!;
    expect(old.required).toBe(false);
  });

  it('a newly added category with new fields appears without code changes', () => {
    const b = makeBundle();
    b.categories.push({ ...b.categories[0]!, id: 'gear', key: 'gear', parent_id: null });
    b.attributes.push(
      {
        ...b.attributes[0]!,
        id: 'n1',
        key: 'colour',
        data_type: 'text',
        storage_column: null,
        is_system: false,
      },
      {
        ...b.attributes[0]!,
        id: 'n2',
        key: 'size_class',
        data_type: 'picklist',
        picklist_id: 'pl-loc',
        storage_column: null,
        is_system: false,
      },
      {
        ...b.attributes[0]!,
        id: 'n3',
        key: 'weight',
        data_type: 'number',
        storage_column: null,
        is_system: false,
      },
    );
    for (const [id, req] of [
      ['n1', true],
      ['n2', false],
      ['n3', false],
    ] as const) {
      b.category_attributes.push({
        category_id: 'gear',
        attribute_id: id,
        section: 'details',
        display_order: 1,
        is_required: req,
        default_value: null,
        visibility_rule: null,
        show_in_list: false,
        show_in_filters: false,
        is_active: true,
      });
    }
    const form = buildCategoryForm(b, 'gear');
    expect(form.fields.map((f) => f.key).sort()).toEqual(['colour', 'size_class', 'weight']);
  });
});

describe('t()', () => {
  it('falls back through language, base language and English', () => {
    expect(t({ en: 'Dairy', es: 'Lácteos' }, 'es-MX')).toBe('Lácteos');
    expect(t({ en: 'Dairy' }, 'fr')).toBe('Dairy');
    expect(t(null, 'en', 'x')).toBe('x');
  });
});
