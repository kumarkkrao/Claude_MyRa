import { describe, expect, it } from 'vitest';
import { compileBlockList, findBlocked } from '../src/moderation.js';

const list = compileBlockList(['shit*', 'ass', 'cock', 'kill yourself', 'fuck*']);

describe('blocked words', () => {
  it('finds a listed word however it is disguised', () => {
    expect(findBlocked('This is SHIT', list)).toEqual(['shit']);
    expect(findBlocked('sh1t product', list)).toEqual(['shit']);
    expect(findBlocked('$hit', list)).toEqual(['shit']);
    expect(findBlocked('shiiiit', list)).toEqual(['shiiiit']);
    expect(findBlocked('s h i t', list)).toEqual(['shit']);
    expect(findBlocked('s.h.i.t!', list)).toEqual(['shit']);
    expect(findBlocked('Shítty', list)).toEqual(['shitty']);
    expect(findBlocked('what an a$$', list)).toEqual(['ass']);
    expect(findBlocked('assss', list)).toEqual(['assss']);
    expect(findBlocked('fucking awful', list)).toEqual(['fucking']);
    expect(findBlocked('you should kill   yourself', list)).toEqual(['kill yourself']);
  });

  it('leaves ordinary words alone', () => {
    for (const t of [
      'Scunthorpe classic glass',
      'A cocktail of assorted nuts, first class',
      'Bought 3 for $5 in 1990',
      'Great value, would buy again!',
      'shiitake mushrooms',
      'as good as new, great!',
      'Pass the glass',
      '',
    ])
      expect(findBlocked(t, list), t).toEqual([]);
  });
});
