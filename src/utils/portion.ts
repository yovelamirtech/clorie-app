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

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * "רבע כוס", "שלושה רבעי כוס", "1 כוס", "כוס וחצי", "2 כוסות", "2 כוסות ורבע"; an amount that isn't in
 * quarters as a decimal number ("1.3 כוסות").
 */
function countQuantity(amount: number, unit: string): string {
  const whole = Math.floor(amount);
  const words = unit.split(' ');
  const plural = PLURAL[words[0]] ? [PLURAL[words[0]], ...words.slice(1)].join(' ') : unit;
  if (!Number.isInteger(amount * 4)) return `${round2(amount)} ${amount > 1 ? plural : unit}`;
  const frac = FRACTION_WORDS[amount - whole];
  if (amount === 0.75) return `שלושה רבעי ${unit}`;
  if (whole === 0 && frac) return `${frac} ${unit}`;
  if (whole <= 1) return frac ? `${unit} ו${frac}` : `${whole} ${unit}`;
  return frac ? `${whole} ${plural} ו${frac}` : `${whole} ${plural}`;
}

/**
 * What the user measures a part by: grams or ml for an item per weight or volume ("100 גרם מבושלת" →
 * "גרם מבושלת", 100 of them in one library unit), otherwise its unit itself ("מצקת"). A weight in brackets
 * only explains a counted unit ("גביע (200 גרם)" is counted in cups), so it's left out.
 */
export function partMeasure(part: PortionPart): { label: string; perUnit: number; counted: boolean } {
  const unit = part.item.unit.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim() || 'מנה';
  // Only a unit that is a weight or volume itself; "חבילה 100 גרם" is counted in packs.
  const measured = unit.replace(/^\d+(?:[.,]\d+)?\s*-?\s*/, '');
  const measure = unitMeasure(measured.split(' ')[0]) ? unitMeasure(unit) : null;
  return measure ? { label: measured, perUnit: measure.amount, counted: false } : { label: unit, perUnit: 1, counted: true };
}

/**
 * A part in the amount the user measures it by (see partMeasure): 180 for "180 גרם מבושלת" of an item
 * per "100 גרם מבושלת", 1.5 for "מצקת וחצי" of an item per "מצקת".
 */
export function partRow(part: PortionPart, measured: number): PortionRow {
  const values = partValues(part);
  const { label, perUnit, counted } = partMeasure(part);
  const amount = Math.max(0, measured) / perUnit;
  const quantity = counted ? countQuantity(amount, label) : `${round2(Math.max(0, measured))} ${label}`;
  return { quantity, amount, calories: Math.round(amount * values.calories), protein: round1(amount * values.protein) };
}

/**
 * How much of a part has `calories`, rounded down so it never goes over: grams or ml to 10, or to 5
 * under 100 ("100 גרם" → "180 גרם"), and other units in quarters ("כוס" → "כוס ושלושה רבעים").
 */
export function portionRow(part: PortionPart, calories: number): PortionRow {
  const values = partValues(part);
  const { perUnit, counted } = partMeasure(part);
  const units = values.calories > 0 && calories > 0 ? calories / values.calories : 0;
  if (counted) return partRow(part, floorTo(units, 0.25));
  const total = units * perUnit;
  return partRow(part, floorTo(total, total >= 100 ? 10 : 5));
}

/** Library foods that can take an amount, matching `query` by name or alias; `exclude` are item ids already picked. */
export function findPortionFoods(library: LibraryItem[], query: string, exclude: string[], limit: number): LibraryItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return library
    .filter((i) => canPortion(i) && !exclude.includes(i.id) && (i.name.toLowerCase().includes(q) || i.aliases.some((a) => a.toLowerCase().includes(q))))
    .slice(0, limit);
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
