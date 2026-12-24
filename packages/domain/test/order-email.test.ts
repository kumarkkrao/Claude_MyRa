import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { htmlToText, merchantOf, readOrderEmail, type OrderEmailOptions } from '../src/order-email.js';

const fx = (name: string) =>
  readFileSync(new URL(`./fixtures/order-emails/${name}`, import.meta.url), 'utf8');
const opts: OrderEmailOptions = {
  orderWords: [
    'your order',
    'order confirmation',
    'order number',
    'order #',
    'order no',
    'has shipped',
    'receipt',
  ],
  skipWords: ['subtotal', 'total', 'shipping', 'tax', 'delivery fee', 'discount', 'paid with', 'gift card'],
  dayFirst: false,
  maxLines: 50,
};
const brief = (lines: { name: string; quantity: number; price: number | null }[]) =>
  lines.map((l) => [l.name, l.quantity, l.price]);

describe('order emails', () => {
  it('reads schema.org order markup: products, barcode, quantity, shop, order number and date', () => {
    const r = readOrderEmail({ html: fx('schema-org.html'), subject: 'Your Brightmart order' }, opts);
    expect(r).toMatchObject({
      is_order: true,
      method: 'schema.org',
      merchant: 'Brightmart',
      order_number: 'BM-5512-9934',
      date: '2026-12-18',
      currency: 'USD',
    });
    expect(brief(r.lines)).toEqual([
      ['Crunchwell Honey Oat Granola 16 oz', 2, 9.98],
      ['Sunvale Baby Monitor Model SV-200', 1, 59],
    ]);
    expect(r.lines[0]).toMatchObject({ brand: 'Crunchwell', barcode: '036000291452' });
  });

  it('reads a forwarded email: the shop is the original sender; totals, tax and details are left out', () => {
    const r = readOrderEmail(
      { from: 'Sam <me@example.test>', subject: 'Fwd: Your Shopwell order', text: fx('forwarded.txt') },
      opts,
    );
    expect(r).toMatchObject({
      is_order: true,
      method: 'text',
      merchant: 'Shopwell',
      order_number: 'SW8812734',
      date: '2026-12-19',
    });
    expect(brief(r.lines)).toEqual([
      ['Peanut Butter Creamy 40 oz', 1, 6.49],
      ["Kids' Tylenol Grape Liquid 4 fl oz", 2, 17.98],
      ['Sunvale Toddler Car Seat Cover', 1, 24.99],
    ]);
  });

  it('reads an order table in HTML', () => {
    const r = readOrderEmail(
      { from: 'Freshway Market <orders@freshway.example>', html: fx('table.html') },
      opts,
    );
    expect(r).toMatchObject({ merchant: 'Freshway Market', order_number: '77-1209-3', date: '2026-12-20' });
    expect(brief(r.lines)).toEqual([
      ['Whole Milk 1 gal', 1, 3.79],
      ['Bananas & Plantains Mix', 3, 2.97],
    ]);
  });

  it('reads "2 x Name  $price" lines', () => {
    const r = readOrderEmail({ from: 'orders@cornerpharmacy.example', text: fx('leading-qty.txt') }, opts);
    expect(r.order_number).toBe('CP-44121');
    expect(r.merchant).toBe('Corner Pharmacy');
    expect(brief(r.lines)).toEqual([
      ['Allergy Relief Tablets 30 ct', 2, 21.98],
      ['Vitamin D3 1000 IU 100 softgels', 1, 8.49],
    ]);
  });

  it('pasted HTML is read as HTML', () => {
    const r = readOrderEmail({ text: fx('table.html') }, opts);
    expect(r.lines).toHaveLength(2);
  });

  it('is not an order: nothing is read', () => {
    const r = readOrderEmail({ subject: 'Winter sale', text: fx('newsletter.txt') }, opts);
    expect(r).toMatchObject({ is_order: false, lines: [] });
  });

  it('turns HTML into lines and cells', () => {
    expect(
      htmlToText('<p>A&amp;B&nbsp;C</p><table><tr><td>x</td><td> y </td></tr></table><style>p{}</style>'),
    ).toBe('A&B C\nx\ty');
    expect(merchantOf('"Amazon.com" <auto-confirm@amazon.com>')).toBe('Amazon.com');
    expect(merchantOf('no-reply <no-reply@shop.walmart.com>')).toBe('Walmart');
    expect(merchantOf('orders@store.example.co.uk')).toBe('Example');
  });
});
