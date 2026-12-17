import { describe, it, expect } from 'vitest';
import {
  canPortion,
  evenShares,
  historyShares,
  partName,
  partValues,
  portionEntry,
  portionKey,
  portionRow,
  portionRows,
  portionTitle,
  partMeasure,
  partRow,
  findPortionFoods,
  savedShares,
  setShare,
  sharesFromAmounts,
  typicalPortion,
  type PortionPart,
} from '../src/utils/portion';
import { perLibraryUnit } from '../src/utils/perUnit';
import type { Entry, LibraryItem } from '../src/types';

const item = (id: string, unit: string, caloriesPerUnit: number, proteinPerUnit?: number, extra: Partial<LibraryItem> = {}): LibraryItem => ({
  id,
  name: id,
  aliases: [],
  unit,
  caloriesPerUnit,
  ...(proteinPerUnit !== undefined ? { proteinPerUnit } : {}),
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...extra,
});

const pasta: PortionPart = { item: item('פסטה', '100 גרם מבושלת', 150, 5.5) };
const sauce: PortionPart = { item: item('בולונז', 'מצקת', 120, 9) };
const cheese: PortionPart = { item: item('פרמזן', 'כף', 20, 2) };

let seq = 0;
const logged = (calories: Record<string, number>, extra: Partial<Entry> = {}): Entry => ({
  id: `e${++seq}`,
  date: '2026-11-01',
  createdAt: new Date(2026, 10, 1, 12, seq).toISOString(),
  originalText: '',
  title: '',
  items: Object.entries(calories).map(([libraryItemId, cal], i) => ({ id: `i${seq}-${i}`, name: libraryItemId, quantity: '', calories: cal, protein: 0, libraryItemId })),
  ...extra,
});

const close = (a: number[], b: number[]) => {
  expect(a).toHaveLength(b.length);
  a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 6));
};

describe('parts', () => {
  it('names a part with its variant, and takes the variant\'s values', () => {
    const borekas = item('בורקס', 'יחידה', 300, 8, { variants: [{ id: 'v1', label: 'קטן', caloriesPerUnit: 150 }] });
    expect(partName({ item: borekas })).toBe('בורקס');
    expect(partName({ item: borekas, variant: borekas.variants![0] })).toBe('בורקס קטן');
    expect(partValues({ item: borekas })).toEqual({ calories: 300, protein: 8 });
    expect(partValues({ item: borekas, variant: borekas.variants![0] })).toEqual({ calories: 150, protein: 0 });
  });

  it('only foods with calories can take a share of a budget', () => {
    expect(canPortion(item('מים', 'כוס', 0))).toBe(false);
    expect(canPortion(item('פסטה', 'כוס', 200))).toBe(true);
    expect(canPortion(item('x', 'יחידה', 100, 0, { variants: [{ id: 'v', label: 'ריק', caloriesPerUnit: 0 }] }))).toBe(false);
  });
});

describe('historyShares', () => {
  it('averages the calorie shares of the latest entries with every part', () => {
    const entries = [
      logged({ פסטה: 300, בולונז: 100 }), // 75/25
      logged({ פסטה: 250, בולונז: 250 }), // 50/50
      logged({ פסטה: 500 }), // not together
      logged({ פסטה: 100, בולונז: 900 }, { planned: true }), // not eaten
    ];
    close(historyShares(entries, [pasta, sauce])!, [0.625, 0.375]);
  });

  it('follows the order of the parts, and sums a part logged twice in an entry', () => {
    const e = logged({ בולונז: 100 });
    e.items.push({ id: 'x', name: 'פסטה', quantity: '', calories: 200, protein: 0, libraryItemId: 'פסטה' }, { id: 'y', name: 'פסטה', quantity: '', calories: 100, protein: 0, libraryItemId: 'פסטה' });
    close(historyShares([e], [sauce, pasta])!, [0.25, 0.75]);
  });

  it('takes only the latest 5 entries', () => {
    const old = Array.from({ length: 3 }, () => logged({ פסטה: 100, בולונז: 300 }, { createdAt: '2026-01-01T00:00:00.000Z' }));
    const recent = Array.from({ length: 5 }, () => logged({ פסטה: 300, בולונז: 100 }));
    close(historyShares([...old, ...recent], [pasta, sauce])!, [0.75, 0.25]);
  });

  it('is null when they were never eaten together, or had no calories', () => {
    expect(historyShares([logged({ פסטה: 300 })], [pasta, sauce])).toBeNull();
    expect(historyShares([logged({ פסטה: 0, בולונז: 0 })], [pasta, sauce])).toBeNull();
  });
});

describe('shares', () => {
  it('splits evenly', () => close(evenShares(3), [1 / 3, 1 / 3, 1 / 3]));

  it('turns amounts in each unit into calorie shares', () => {
    // 1.8 × 150 = 270 and 1 × 120 = 120.
    close(sharesFromAmounts([pasta, sauce], [1.8, 1])!, [270 / 390, 120 / 390]);
    expect(sharesFromAmounts([pasta, sauce], [0, 0])).toBeNull();
    expect(sharesFromAmounts([pasta, sauce], [1])).toBeNull();
    expect(sharesFromAmounts([pasta, sauce], [1, -1])).toBeNull();
    expect(sharesFromAmounts([pasta, sauce], [1, NaN])).toBeNull();
  });

  it('moving one share keeps the ratio between the others', () => {
    close(setShare([0.5, 0.5], 0, 0.7), [0.7, 0.3]);
    close(setShare([0.5, 0.3, 0.2], 0, 0.75), [0.75, 0.15, 0.1]);
    close(setShare([1, 0, 0], 0, 0.4), [0.4, 0.3, 0.3]);
    close(setShare([0.5, 0.5], 1, 2), [0, 1]);
    close(setShare([1], 0, 0.3), [1]);
  });
});

describe('saved usual servings', () => {
  it('saves and finds them by the item ids, in any order', () => {
    const saved = { [portionKey([sauce, pasta])]: typicalPortion([pasta, sauce], new Map([['פסטה', 1.8], ['בולונז', 1]])) };
    expect(portionKey([pasta, sauce])).toBe(portionKey([sauce, pasta]));
    close(savedShares(saved, [sauce, pasta])!, [120 / 390, 270 / 390]);
  });

  it('drops a serving whose unit changed since', () => {
    const saved = { [portionKey([pasta, sauce])]: typicalPortion([pasta, sauce], new Map([['פסטה', 1.8], ['בולונז', 1]])) };
    expect(savedShares(saved, [pasta, { item: { ...sauce.item, unit: '100 גרם' } }])).toBeNull();
    expect(savedShares(saved, [pasta, cheese])).toBeNull();
    expect(savedShares(undefined, [pasta, sauce])).toBeNull();
  });
});

describe('portionRow', () => {
  it('weighs an item per 100 grams in grams, rounded down to 10', () => {
    // 290 / 150 × 100 = 193.3 g.
    expect(portionRow(pasta, 290)).toEqual({ quantity: '190 גרם מבושלת', amount: 1.9, calories: 285, protein: 10.5 });
  });

  it('rounds to 5 under 100 grams, and handles a unit of one gram', () => {
    expect(portionRow({ item: item('אורז', 'גרם', 3.6) }, 300)).toMatchObject({ quantity: '80 גרם', calories: 288 });
    expect(portionRow({ item: item('שמן', '100 מ"ל', 880) }, 100)).toMatchObject({ quantity: '10 מ"ל', calories: 88 });
  });

  it('counts other units in quarters', () => {
    expect(portionRow(sauce, 200)).toMatchObject({ quantity: 'מצקת וחצי', amount: 1.5, calories: 180, protein: 13.5 });
    expect(portionRow({ item: item('אורז', 'כוס', 200) }, 450)).toMatchObject({ quantity: '2 כוסות ורבע', amount: 2.25 });
    expect(portionRow({ item: item('אורז', 'כוס', 200) }, 200)).toMatchObject({ quantity: '1 כוס', amount: 1 });
    expect(portionRow({ item: item('אורז', 'כוס', 200) }, 150)).toMatchObject({ quantity: 'שלושה רבעי כוס', amount: 0.75 });
    expect(portionRow({ item: item('פיתה', 'פיתה', 200) }, 600)).toMatchObject({ quantity: '3 פיתות' });
    expect(portionRow({ item: item('אורז', 'כוס', 200) }, 60)).toMatchObject({ quantity: 'רבע כוס', amount: 0.25 });
    expect(portionRow({ item: item('אורז', 'כוס', 200) }, 100)).toMatchObject({ quantity: 'חצי כוס', amount: 0.5 });
    expect(portionRow({ item: item('אורז', 'כוס', 200) }, 350)).toMatchObject({ quantity: 'כוס ושלושה רבעים', amount: 1.75 });
    expect(portionRow({ item: item('אורז', 'כוס', 200) }, 550)).toMatchObject({ quantity: '2 כוסות ושלושה רבעים', amount: 2.75 });
  });

  it('reads back every counted amount it writes', () => {
    const rice = { item: item('אורז', 'כוס', 100) };
    for (let q = 0.25; q <= 4; q += 0.25) {
      const row = portionRow(rice, q * 100);
      expect(row.amount, row.quantity).toBe(q);
      expect(perLibraryUnit(row.quantity, row.calories, 0, 'כוס')?.caloriesPerUnit, row.quantity).toBe(100);
    }
  });

  it('counts a unit with its weight in brackets as the unit, without the brackets', () => {
    expect(portionRow({ item: item('יוגורט', 'גביע (200 גרם)', 120) }, 250)).toMatchObject({ quantity: '2 גביעים', amount: 2 });
    expect(portionRow({ item: item('שוקולד', 'חבילה 100 גרם', 500) }, 300)).toMatchObject({ quantity: 'חצי חבילה 100 גרם' });
  });

  it('never goes over the calories it gets', () => {
    for (const cal of [1, 37, 99, 151, 289, 333, 777]) {
      for (const p of [pasta, sauce, cheese]) expect(portionRow(p, cal).calories).toBeLessThanOrEqual(cal);
    }
  });

  it('gives nothing for no calories', () => {
    expect(portionRow(sauce, 0)).toMatchObject({ quantity: '0 מצקת', amount: 0, calories: 0 });
    expect(portionRow(pasta, 0)).toMatchObject({ quantity: '0 גרם מבושלת', amount: 0 });
    expect(portionRow({ item: item('מים', 'כוס', 0) }, 200)).toMatchObject({ amount: 0, calories: 0 });
  });

  it('writes a quantity the library unit reads back', () => {
    for (const [p, cal] of [[pasta, 290], [sauce, 200], [{ item: item('אורז', 'כוס', 200) }, 450], [{ item: item('יוגורט', 'גביע (200 גרם)', 120) }, 250]] as const) {
      const row = portionRow(p, cal);
      const per = perLibraryUnit(row.quantity, row.calories, row.protein, p.item.unit);
      expect(per?.caloriesPerUnit, row.quantity).toBe(p.item.caloriesPerUnit);
    }
  });

  it('splits a budget by the shares', () => {
    const rows = portionRows([pasta, sauce], [0.6, 0.4], 500);
    expect(rows.map((r) => r.quantity)).toEqual(['200 גרם מבושלת', 'מצקת וחצי']);
    expect(portionRows([pasta], [1], -50)[0].amount).toBe(0);
  });
});

describe('partRow', () => {
  it('takes an amount in what the food is measured by', () => {
    expect(partRow(pasta, 180)).toEqual({ quantity: '180 גרם מבושלת', amount: 1.8, calories: 270, protein: 9.9 });
    expect(partRow(sauce, 1.5)).toMatchObject({ quantity: 'מצקת וחצי', calories: 180 });
    expect(partRow(sauce, 1.3)).toMatchObject({ quantity: '1.3 מצקות', calories: 156 });
    expect(partRow(sauce, 0.4)).toMatchObject({ quantity: '0.4 מצקת', calories: 48 });
    expect(partRow(sauce, -2)).toMatchObject({ amount: 0, calories: 0 });
  });

  it('reads back a decimal amount it writes', () => {
    const row = partRow(sauce, 1.3);
    expect(perLibraryUnit(row.quantity, row.calories, row.protein, 'מצקת')?.caloriesPerUnit).toBe(120);
  });

  it('says what each food is measured by', () => {
    expect(partMeasure(pasta)).toEqual({ label: 'גרם מבושלת', perUnit: 100, counted: false });
    expect(partMeasure(sauce)).toEqual({ label: 'מצקת', perUnit: 1, counted: true });
    expect(partMeasure({ item: item('יוגורט', 'גביע (200 גרם)', 120) })).toEqual({ label: 'גביע', perUnit: 1, counted: true });
  });
});

describe('findPortionFoods', () => {
  const lib = [pasta.item, sauce.item, cheese.item, item('מים', 'כוס', 0), { ...item('x', 'כף', 10), name: 'Pesto', aliases: ['רוטב ירוק'] }];
  it('finds by name or alias, any case, without excluded or calorie-less foods', () => {
    expect(findPortionFoods(lib, '  ', [], 6)).toEqual([]);
    expect(findPortionFoods(lib, 'pesto', [], 6).map((i) => i.id)).toEqual(['x']);
    expect(findPortionFoods(lib, 'רוטב', [], 6).map((i) => i.id)).toEqual(['x']);
    expect(findPortionFoods(lib, 'פ', [], 6).map((i) => i.id)).toEqual(['פסטה', 'פרמזן']);
    expect(findPortionFoods(lib, 'פ', ['פרמזן'], 6).map((i) => i.id)).toEqual(['פסטה']);
    expect(findPortionFoods(lib, 'פ', [], 1).map((i) => i.id)).toEqual(['פסטה']);
    expect(findPortionFoods(lib, 'מים', [], 6)).toEqual([]);
  });
});

describe('portionEntry', () => {
  const now = new Date(2026, 10, 4, 12, 0);

  it('joins the names into a title', () => {
    expect(portionTitle([])).toBe('');
    expect(portionTitle(['פסטה'])).toBe('פסטה');
    expect(portionTitle(['פסטה', 'בולונז'])).toBe('פסטה ובולונז');
    expect(portionTitle(['פסטה', 'בולונז', 'פרמזן'])).toBe('פסטה, בולונז ופרמזן');
  });

  it('is worked out locally, with each part linked to its library item', () => {
    const variant = { id: 'v', label: 'ביתי', caloriesPerUnit: 120, proteinPerUnit: 9 };
    const parts: PortionPart[] = [pasta, { item: { ...sauce.item, variants: [variant] }, variant }];
    const rows = portionRows(parts, [0.6, 0.4], 500);
    const e = portionEntry(parts, rows, '2026-11-04', now, 'dinner');
    expect(e).toMatchObject({
      date: '2026-11-04',
      createdAt: now.toISOString(),
      title: 'פסטה ובולונז ביתי',
      originalText: 'פסטה, 200 גרם מבושלת; בולונז ביתי, מצקת וחצי',
      mealType: 'dinner',
      computedLocally: true,
      items: [
        { name: 'פסטה', quantity: '200 גרם מבושלת', calories: 300, protein: 11, libraryItemId: 'פסטה' },
        { name: 'בולונז ביתי', quantity: 'מצקת וחצי', calories: 180, protein: 13.5, libraryItemId: 'בולונז', variantId: 'v' },
      ],
    });
    expect(e.planned).toBeUndefined();
    expect(e.items[0].variantId).toBeUndefined();
  });

  it('leaves out parts with nothing in them, and plans a later day', () => {
    const rows = portionRows([pasta, cheese], [1, 0], 300);
    const e = portionEntry([pasta, cheese], rows, '2026-11-05', now, 'lunch');
    expect(e.items.map((i) => i.name)).toEqual(['פסטה']);
    expect(e.title).toBe('פסטה');
    expect(e.planned).toBe(true);
  });
});
