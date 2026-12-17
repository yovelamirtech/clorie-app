import type { Entry, LibraryItem, LibraryVariant, MealType, TypicalPortion } from '../types';
import { SINGULAR, unitMeasure } from './perUnit';
import { toDateKey } from './dates';
import { round1, uid } from './common';

/** One library food in a portion the user puts together, with the variant they picked (if it has variants). */
export type PortionPart = { item: LibraryItem; variant?: LibraryVariant };

/** How much of one part fits its share of the budget, in the part's own library unit. */
export type PortionRow = { quantity: string; amount: number; calories: number; protein: number };

/** How many past entries with all the parts together the usual ratio is taken from. */
const HISTORY_ENTRIES = 5;

export const partName = (p: PortionPart) => (p.variant ? `${p.item.name} ${p.variant.label}` : p.item.name);

export function partValues(p: PortionPart): { calories: number; protein: number } {
  if (p.variant) return { calories: p.variant.caloriesPerUnit, protein: p.variant.proteinPerUnit ?? 0 };
  return { calories: p.item.caloriesPerUnit, protein: p.item.proteinPerUnit ?? 0 };
}

/** A food that can take a share of a calorie budget: it has calories per unit. */
export const canPortion = (item: LibraryItem) =>
  item.variants?.length ? item.variants.some((v) => v.caloriesPerUnit > 0) : item.caloriesPerUnit > 0;

const normalize = (weights: number[]): number[] | null => {
  const total = weights.reduce((s, w) => s + w, 0);
  return total > 0 && Number.isFinite(total) ? weights.map((w) => w / total) : null;
};

export const evenShares = (n: number): number[] => Array.from({ length: n }, () => 1 / n);

/**
 * Each part's share of the calories, as the user usually has them together: from the latest entries
 * (not planned ones) that have every part's library item, averaged. Variants don't matter here. Null
 * when the parts were never logged together.
 */
export function historyShares(entries: Entry[], parts: PortionPart[]): number[] | null {
  const ids = parts.map((p) => p.item.id);
  const together = entries
    .filter((e) => !e.planned && ids.every((id) => e.items.some((it) => it.libraryItemId === id)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, HISTORY_ENTRIES)
    .flatMap((e) => {
      const shares = normalize(ids.map((id) => e.items.filter((it) => it.libraryItemId === id).reduce((s, it) => s + it.calories, 0)));
      return shares ? [shares] : [];
    });
  if (!together.length) return null;
  return normalize(ids.map((_, i) => together.reduce((s, shares) => s + shares[i], 0)));
}

/** Calorie shares from an amount of each part, in its own unit (like a typical serving the AI gave). */
export function sharesFromAmounts(parts: PortionPart[], amounts: number[]): number[] | null {
  if (amounts.length !== parts.length || amounts.some((a) => !(a >= 0))) return null;
  return normalize(parts.map((p, i) => amounts[i] * partValues(p).calories));
}

/** The key a usual serving of these parts is saved under: their item ids, sorted. */
export const portionKey = (parts: PortionPart[]) => parts.map((p) => p.item.id).sort().join(',');

/** A usual serving to save, from the AI's amounts by item id. */
export const typicalPortion = (parts: PortionPart[], amounts: ReadonlyMap<string, number>): TypicalPortion =>
  parts.map((p) => ({ itemId: p.item.id, unit: p.item.unit, amount: amounts.get(p.item.id) ?? 0 }));

/**
 * Calorie shares from a saved usual serving of these parts. Null when there is none, or when an item's
 * unit changed since, so its amount means something else now.
 */
export function savedShares(saved: Readonly<Record<string, TypicalPortion>> | undefined, parts: PortionPart[]): number[] | null {
  const key = portionKey(parts);
  const portion = saved && Object.hasOwn(saved, key) ? saved[key] : undefined;
  if (!Array.isArray(portion)) return null;
  const amounts: number[] = [];
  for (const p of parts) {
    const amount = portion.find((x) => x.itemId === p.item.id && x.unit === p.item.unit)?.amount;
    if (amount === undefined) return null;
    amounts.push(amount);
  }
  return sharesFromAmounts(parts, amounts);
}

/** Set part `i`'s share; the others keep their ratio to each other and fill the rest. */
export function setShare(shares: number[], i: number, value: number): number[] {
  if (shares.length < 2) return shares.map(() => 1);
  const v = Math.min(1, Math.max(0, value));
  const othersTotal = shares.reduce((s, x, j) => (j === i ? s : s + x), 0);
  return shares.map((x, j) => {
    if (j === i) return v;
    return othersTotal > 0 ? (x / othersTotal) * (1 - v) : (1 - v) / (shares.length - 1);
  });
}

// Tiny slack, so 0.75 * 4 = 2.9999… still floors to 3.
const floorTo = (n: number, step: number) => Math.floor(n / step + 1e-9) * step;

const PLURAL: Record<string, string> = {};
for (const [plural, singular] of Object.entries(SINGULAR)) PLURAL[singular] ??= plural;

// Fractions in words: "¼" next to a number shows in the wrong order in right-to-left text.
const FRACTION_WORDS: Record<number, string> = { 0.25: 'רבע', 0.5: 'חצי', 0.75: 'שלושה רבעים' };

/** "רבע כוס", "שלושה רבעי כוס", "1 כוס", "כוס וחצי", "2 כוסות", "2 כוסות ורבע". `amount` is in quarters. */
function countQuantity(amount: number, unit: string): string {
  const whole = Math.floor(amount);
  const frac = FRACTION_WORDS[amount - whole];
  if (amount === 0.75) return `שלושה רבעי ${unit}`;
  if (whole === 0 && frac) return `${frac} ${unit}`;
  if (whole <= 1) return frac ? `${unit} ו${frac}` : `${whole} ${unit}`;
  const words = unit.split(' ');
  const plural = PLURAL[words[0]] ? [PLURAL[words[0]], ...words.slice(1)].join(' ') : unit;
  return frac ? `${whole} ${plural} ו${frac}` : `${whole} ${plural}`;
}

/**
 * How much of a part has `calories`, rounded down so it never goes over, in the unit the user measures
 * it by: grams or ml for an item per weight or volume ("100 גרם" → "180 גרם", to 10, or to 5 under
 * 100), otherwise quarters of its unit ("כוס" → "כוס ושלושה רבעים"). A weight in brackets only explains a
 * counted unit ("גביע (200 גרם)" is counted in cups), so it's left out of the quantity.
 */
export function portionRow(part: PortionPart, calories: number): PortionRow {
  const values = partValues(part);
  const unit = part.item.unit.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim() || 'מנה';
  const units = values.calories > 0 && calories > 0 ? calories / values.calories : 0;
  // Only a unit that is a weight or volume itself; "חבילה 100 גרם" is counted in packs.
  const measured = unit.replace(/^\d+(?:[.,]\d+)?\s*-?\s*/, '');
  const measure = unitMeasure(measured.split(' ')[0]) ? unitMeasure(unit) : null;
  let amount: number;
  let quantity: string;
  if (measure) {
    const total = units * measure.amount;
    const size = floorTo(total, total >= 100 ? 10 : 5);
    amount = size / measure.amount;
    // "100 גרם מבושל" → "180 גרם מבושל"; "גרם" → "180 גרם".
    quantity = `${size} ${measured}`;
  } else {
    amount = floorTo(units, 0.25);
    quantity = countQuantity(amount, unit);
  }
  return { quantity, amount, calories: Math.round(amount * values.calories), protein: round1(amount * values.protein) };
}

/** The rows for a budget split by `shares`. */
export const portionRows = (parts: PortionPart[], shares: number[], budget: number): PortionRow[] =>
  parts.map((p, i) => portionRow(p, Math.max(0, budget) * (shares[i] ?? 0)));

/** "פסטה", "פסטה ובולונז", "פסטה, בולונז ופרמזן". */
export function portionTitle(names: string[]): string {
  if (names.length < 2) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ו${names[names.length - 1]}`;
}

/** The diary entry for a portion, worked out without the AI. Parts with nothing in them are left out; an entry for a later day is planned. */
export function portionEntry(parts: PortionPart[], rows: PortionRow[], date: string, now: Date, mealType: MealType): Entry {
  const kept = parts.flatMap((p, i) => (rows[i] && rows[i].amount > 0 ? [{ p, row: rows[i] }] : []));
  return {
    id: uid(),
    date,
    createdAt: now.toISOString(),
    originalText: kept.map(({ p, row }) => `${partName(p)}, ${row.quantity}`).join('; '),
    title: portionTitle(kept.map(({ p }) => partName(p))),
    items: kept.map(({ p, row }) => ({
      id: uid(),
      name: partName(p),
      quantity: row.quantity,
      calories: row.calories,
      protein: row.protein,
      libraryItemId: p.item.id,
      ...(p.variant ? { variantId: p.variant.id } : {}),
    })),
    mealType,
    computedLocally: true,
    ...(date > toDateKey(now) ? { planned: true } : {}),
  };
}
