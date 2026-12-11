import { describe, expect, it } from 'vitest';
import { buildCategoryForm, validateValues } from '../src/index.js';
import { makeBundle } from './fixture';

const form = () => buildCategoryForm(makeBundle(), 'dairy');
const codes = (r: { errors: { field: string; code: string }[] }) =>
  r.errors.map((e) => `${e.field}:${e.code}`);

describe('validateValues', () => {
  it('enforces required fields', () => {
    expect(codes(validateValues(form(), {}))).toEqual(['expiry_date:required']);
  });

  it('accepts a valid item and drops nothing known', () => {
    const r = validateValues(form(), {
      expiry_date: '2027-01-10',
      lot_number: 'A-100',
      storage_location: 'fridge',
      net_content: { value: 500, unit: 'ml' },
    });
    expect(r.ok).toBe(true);
    expect(r.cleaned.lot_number).toBe('A-100');
  });

  it('checks types, picklist values, units and dates', () => {
    const r = validateValues(form(), {
      expiry_date: '2027-02-30',
      storage_location: 'garage',
      net_content: { value: 1, unit: 'lb' },
      link: 'ftp://x',
    });
    expect(codes(r).sort()).toEqual([
      'expiry_date:date',
      'link:url',
      'net_content:unit',
      'storage_location:picklist',
    ]);
  });

  it('rejects an inactive picklist value on new data but keeps it on existing records', () => {
    expect(validateValues(form(), { expiry_date: '2027-01-01', storage_location: 'cellar' }).ok).toBe(false);
    expect(
      validateValues(
        form(),
        { expiry_date: '2027-01-01', storage_location: 'cellar' },
        { previous: { storage_location: 'cellar' } },
      ).ok,
    ).toBe(true);
  });

  it('applies cross-field rules', () => {
    const r = validateValues(form(), { expiry_date: '2026-01-01', purchase_date: '2026-02-01' });
    expect(codes(r)).toEqual(['expiry_date:cross_field_compare']);
  });

  it('applies regex rules', () => {
    expect(codes(validateValues(form(), { expiry_date: '2027-01-01', lot_number: 'bad lot!' }))).toEqual([
      'lot_number:regex',
    ]);
  });

  it('hides fields by visibility rule and requires them with required_if', () => {
    const hidden = validateValues(form(), { expiry_date: '2027-01-01', opened_date: '2026-01-01' });
    expect(hidden.cleaned.opened_date).toBeUndefined();
    const missing = validateValues(form(), { expiry_date: '2027-01-01', opened: true });
    expect(missing.errors).toEqual([
      expect.objectContaining({
        field: 'opened_date',
        code: 'required',
        message: 'Tell us when it was opened',
      }),
    ]);
    const future = validateValues(
      form(),
      { expiry_date: '2027-01-01', opened: true, opened_date: '2030-01-01' },
      { today: '2026-12-11' },
    );
    expect(codes(future)).toEqual(['opened_date:date_before']);
  });

  it('reports warnings separately from errors', () => {
    const r = validateValues(form(), { expiry_date: '2027-01-01', net_content: { value: 20000, unit: 'g' } });
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.code)).toEqual(['max']);
  });

  it('rejects unknown fields', () => {
    expect(codes(validateValues(form(), { expiry_date: '2027-01-01', hacker: 'x' }))).toEqual([
      'hacker:unknown_field',
    ]);
  });

  it('enforces a field an admin just made required', () => {
    const b = makeBundle();
    b.category_attributes.find((c) => c.category_id === 'food' && c.attribute_id === 'a-lot')!.is_required =
      true;
    const r = validateValues(buildCategoryForm(b, 'dairy'), { expiry_date: '2027-01-01' });
    expect(codes(r)).toEqual(['lot_number:required']);
  });
});
