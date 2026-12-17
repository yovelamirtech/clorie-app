import { useMemo, useRef, useState } from 'react';
import { AiError, typicalPortions } from '../ai';
import { useStore } from '../store/store';
import type { Entry, LibraryItem, MealType } from '../types';
import { entryCalories, entryTime, fmt1, fmtInt, parseNum } from '../utils/common';
import { todayKey } from '../utils/dates';
import { MEAL_LABELS, MEAL_TYPES, mealBudget, mealByTime } from '../utils/meals';
import {
  canPortion,
  evenShares,
  historyShares,
  partName,
  portionEntry,
  portionKey,
  portionRows,
  savedShares,
  setShare,
  sharesFromAmounts,
  typicalPortion,
  type PortionPart,
} from '../utils/portion';
import { Dialog } from './Dialog';
import { Close } from './Icons';

/** Most foods in one portion. */
export const MAX_PARTS = 4;
/** Most search results shown at once. */
const MAX_MATCHES = 6;

/** Where the ratio between the foods came from. */
type RatioSource = 'single' | 'history' | 'ai' | 'loading' | 'even';
type Ratio = { source: RatioSource; shares: number[]; error?: string };

type Props = {
  date: string;
  dayEntries: Entry[];
  target: number | null;
  marked: MealType | null; // the meal marked on the screen; null = by the time
  onSubmit: (entry: Entry) => void;
  onCancel: () => void;
};

const SOURCE_TEXT: Record<Exclude<RatioSource, 'single' | 'loading'>, string> = {
  history: 'היחס לפי מה שרשמת בעבר.',
  ai: 'יחס מקובל, לפי ה-AI.',
  even: 'חלוקה שווה.',
};

const matches = (item: LibraryItem, q: string) =>
  item.name.toLowerCase().includes(q) || item.aliases.some((a) => a.toLowerCase().includes(q));

/**
 * "הרכב מנה": the user picks foods from the library and a calorie budget, and gets how much of each to
 * take, in each food's own unit. The ratio between them comes from the entries where they were eaten
 * together; else from a usual serving the AI gives (saved for next time); and the user can change it.
 */
export function PortionComposer({ date, dayEntries, target, marked, onSubmit, onCancel }: Props) {
  const { library, entries, settings, ui, actions } = useStore();
  const [parts, setParts] = useState<PortionPart[]>([]);
  const [ratio, setRatio] = useState<Ratio>({ source: 'single', shares: [] });
  const [query, setQuery] = useState('');
  const [meal, setMeal] = useState<MealType>(() => marked ?? mealByTime(new Date()));
  // Bumped on every change of foods, so an answer for foods no longer picked is dropped.
  const request = useRef(0);

  // Planned entries count as eaten, as in the meal suggestions.
  const eaten = useMemo(() => new Set(dayEntries.map((e) => e.mealType ?? mealByTime(new Date(entryTime(e))))), [dayEntries]);
  const remaining = target === null ? null : target - dayEntries.reduce((s, e) => s + entryCalories(e), 0);
  const budgetFor = (m: MealType) => (remaining === null ? null : mealBudget(m, remaining, eaten).calories);
  const [budget, setBudget] = useState(() => String(budgetFor(meal) ?? ''));
  const mealCalories = budgetFor(meal);
  const budgetN = Math.max(0, parseNum(budget) ?? 0);

  const rows = portionRows(parts, ratio.shares, budgetN);
  const total = rows.reduce((s, r) => s + r.calories, 0);
  const protein = rows.reduce((s, r) => s + r.protein, 0);

  const q = query.trim().toLowerCase();
  const found = q
    ? library.filter((i) => canPortion(i) && !parts.some((p) => p.item.id === i.id) && matches(i, q)).slice(0, MAX_MATCHES)
    : [];

  /** New foods: work out their ratio again. */
  const changeParts = (next: PortionPart[]) => {
    setParts(next);
    const id = ++request.current;
    if (next.length < 2) return setRatio({ source: 'single', shares: next.map(() => 1) });
    const even = evenShares(next.length);
    const history = historyShares(entries, next);
    if (history) return setRatio({ source: 'history', shares: history });
    const saved = savedShares(ui.typicalPortions, next);
    if (saved) return setRatio({ source: 'ai', shares: saved });
    if (!settings.apiKey.trim()) return setRatio({ source: 'even', shares: even });

    setRatio({ source: 'loading', shares: even });
    typicalPortions({ apiKey: settings.apiKey, model: settings.model }, next)
      .then((amounts) => {
        actions.updateUi((cur) => ({ typicalPortions: { ...cur.typicalPortions, [portionKey(next)]: typicalPortion(next, amounts) } }));
        if (id !== request.current) return;
        const shares = sharesFromAmounts(next, next.map((p) => amounts.get(p.item.id) ?? 0));
        setRatio(shares ? { source: 'ai', shares } : { source: 'even', shares: even });
      })
      .catch((e: unknown) => {
        if (id !== request.current) return;
        setRatio({ source: 'even', shares: even, error: e instanceof AiError ? e.message : String(e) });
      });
  };

  const add = (item: LibraryItem) => {
    setQuery('');
    changeParts([...parts, { item, variant: item.variants?.find((v) => v.caloriesPerUnit > 0) }]);
  };

  const pickMeal = (m: MealType) => {
    setMeal(m);
    const calories = budgetFor(m);
    if (calories !== null) setBudget(String(calories));
  };

  return (
    <Dialog title="הרכב מנה" onClose={onCancel}>
      <div className="flex flex-wrap gap-1.5 chips-sm" role="group" aria-label="ארוחה">
        {MEAL_TYPES.map((m) => (
          <button key={m} type="button" className={`chip ${meal === m ? 'chip-on' : ''}`} aria-pressed={meal === m} onClick={() => pickMeal(m)}>
            {MEAL_LABELS[m]}
          </button>
        ))}
      </div>

      <label className="flex items-center gap-2 mt-3 text-[0.9rem] font-medium">
        תקציב
        <input className="input input-sm num" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value)} />
        קלוריות
      </label>
      {remaining === null ? (
        <p className="hint">אין יעד יומי, אז כדאי לכתוב כמה קלוריות.</p>
      ) : remaining <= 0 ? (
        <p className="hint">חרגת מהיעד {date === todayKey() ? 'היום' : 'ביום הזה'}.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5 mt-2 chips-sm">
          <button type="button" className="chip" onClick={() => setBudget(String(mealCalories))}>
            {meal === 'snack' ? 'לנשנוש' : `לארוחת ${MEAL_LABELS[meal]}`}: <span className="num">{fmtInt(mealCalories ?? 0)}</span>
          </button>
          <button type="button" className="chip" onClick={() => setBudget(String(remaining))}>
            כל מה שנשאר: <span className="num">{fmtInt(remaining)}</span>
          </button>
        </div>
      )}

      {parts.length > 0 && (
        <ul className="list-none mt-3 p-0 flex flex-col gap-2">
          {parts.map((p, i) => {
            const row = rows[i];
            const variants = p.item.variants?.filter((v) => v.caloriesPerUnit > 0) ?? [];
            return (
              <li key={p.item.id} className="border border-border rounded-app px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="flex-1 min-w-0 font-semibold">{p.item.name}</span>
                  <button
                    type="button"
                    className="icon-btn icon-btn-sm"
                    aria-label={`הסרת ${p.item.name}`}
                    onClick={() => changeParts(parts.filter((_, j) => j !== i))}
                  >
                    <Close size={16} />
                  </button>
                </div>
                {variants.length > 1 && (
                  <div className="flex flex-wrap gap-1.5 mt-1 chips-sm" role="group" aria-label={`סוג של ${p.item.name}`}>
                    {variants.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        className={`chip ${p.variant?.id === v.id ? 'chip-on' : ''}`}
                        aria-pressed={p.variant?.id === v.id}
                        onClick={() => setParts(parts.map((x, j) => (j === i ? { ...x, variant: v } : x)))}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex justify-between items-baseline gap-2 mt-1">
                  <span className="font-medium" data-testid="portion-quantity">{row.quantity}</span>
                  <span className="text-muted text-[0.85rem]">
                    <span className="num">{fmtInt(row.calories)}</span> קל׳ · <span className="num">{fmt1(row.protein)}</span> ג׳ חלבון
                  </span>
                </div>
                {parts.length > 1 && (
                  <input
                    type="range"
                    className="w-full mt-1.5 accent-accent"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round((ratio.shares[i] ?? 0) * 100)}
                    disabled={ratio.source === 'loading'}
                    aria-label={`כמה ${partName(p)}`}
                    onChange={(e) => setRatio((r) => ({ ...r, shares: setShare(r.shares, i, Number(e.target.value) / 100) }))}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}

      {parts.length > 1 && (
        <div className="hint" role="status">
          {ratio.source === 'loading' ? (
            <span className="flex items-center gap-2"><span className="spinner" /> מחפש יחס מקובל…</span>
          ) : ratio.source !== 'single' && (
            <>
              {ratio.error && <>לא הצלחתי לקבל יחס מקובל: {ratio.error} </>}
              {SOURCE_TEXT[ratio.source]} אפשר לשנות עם הפסים.
            </>
          )}
        </div>
      )}

      {parts.length < MAX_PARTS && (
        <div className="mt-3">
          <input
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={parts.length ? 'להוסיף עוד מהמאגר' : 'מה במנה? חיפוש במאגר'}
            aria-label="חיפוש במאגר"
          />
          {q && (
            <ul className="list-none mt-1.5 p-0 flex flex-col">
              {found.map((item) => (
                <li key={item.id}>
                  <button type="button" className="w-full text-start px-2 py-2 border-0 border-b border-border bg-transparent cursor-pointer" onClick={() => add(item)}>
                    {item.name} <span className="text-muted text-[0.85rem]">· {item.unit}</span>
                  </button>
                </li>
              ))}
              {!found.length && <li className="hint">לא נמצא במאגר.</li>}
            </ul>
          )}
        </div>
      )}

      {parts.length > 0 && (
        <p className="mt-3 mb-0 font-semibold">
          סה״כ <span className="num">{fmtInt(total)}</span> קלוריות · <span className="num">{fmt1(protein)}</span> ג׳ חלבון
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2 mt-4">
        <button type="button" className="btn" onClick={onCancel}>ביטול</button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={total <= 0 || ratio.source === 'loading'}
          onClick={() => onSubmit(portionEntry(parts, rows, date, new Date(), meal))}
        >
          רישום
        </button>
      </div>
    </Dialog>
  );
}
