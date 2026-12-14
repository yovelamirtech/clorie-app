import { useEffect, useRef, useState } from 'react';
import { MAX_CORRECTION_LENGTH } from '../ai';
import type { Entry, EntryItem, LibraryItem } from '../types';
import { useStore } from '../store/store';
import { atTime, clockTime, timeLabel, toDateKey, todayKey } from '../utils/dates';
import { perLibraryUnit, perUnitFrom, unitMeasure } from '../utils/perUnit';
import { withoutMealPrefix } from '../utils/meals';
import { CALORIE_WARNING, entryCalories, entryTime, fmt1, fmtInt, parseNum, round1 } from '../utils/common';
import { ConfirmDialog, Dialog } from './Dialog';
import { LibraryItemForm, type LibraryDraft } from './LibraryItemForm';
import { Book, Check, Pencil, Refresh, Trash, Warn } from './Icons';
import { TimeChip } from './TimeChip';

type Suggestion = { itemId: string; draft: LibraryDraft; isUpdate: boolean; basis: string };
type Values = { caloriesPerUnit: number; proteinPerUnit: number };
/** An edited item whose quantity isn't in its library item's unit; `item` has the new values. */
type Mismatch = { item: EntryItem; libItem: LibraryItem };

/** `libItem` with new per-unit values, for the variant eaten when it has variants. Its unit stays. */
function updateDraft(libItem: LibraryItem, variantId: string | undefined, values: Values): LibraryDraft {
  if (!libItem.variants?.length) return { ...libItem, ...values };
  return { ...libItem, variants: libItem.variants.map((v) => (v.id === variantId ? { ...v, ...values } : v)) };
}

/**
 * Asks how to update a library item from an edit whose quantity isn't in the item's unit ("6 שניצלים" for an
 * item per "100 גרם"): by the amount in the item's unit, which the user types, or as a separate item.
 */
function MismatchDialog({ mismatch, onAmount, onSeparate, onClose }: {
  mismatch: Mismatch;
  onAmount: (units: number, amountText: string) => void;
  onSeparate: () => void;
  onClose: () => void;
}) {
  const { item, libItem } = mismatch;
  const [amount, setAmount] = useState('');
  const measure = unitMeasure(libItem.unit);
  const n = parseNum(amount);
  const valid = n !== null && n > 0;
  const what = item.quantity || item.name;
  return (
    <Dialog title="היחידות לא תואמות" onClose={onClose}>
      <p className="hint">
        "{libItem.name}" רשום במאגר לפי {libItem.unit}, והכמות ברישום היא "{what}". אי אפשר לחשב מזה ערך ל{libItem.unit} בלי לנחש, אז המאגר לא עודכן. לעדכן אותו?
      </p>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          onAmount(measure ? n / measure.amount : n, measure ? `${fmt1(n)} ${measure.measure}` : `${fmt1(n)} × ${libItem.unit}`);
        }}
      >
        <label className="flex flex-col gap-1 text-[0.9rem] font-medium [&_.input]:font-normal">
          {measure ? `כמה ${measure.measure} היו ב"${what}"?` : `כמה פעמים "${libItem.unit}" היו ב"${what}"?`}
          <input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>לא לעדכן</button>
          <button type="button" className="btn" onClick={onSeparate}>שמירה כפריט נפרד</button>
          <button type="submit" className="btn btn-primary" disabled={!valid}>עדכון לפי הכמות</button>
        </div>
      </form>
    </Dialog>
  );
}

/** `item` without the safety margin the AI added (its calories already include it). */
function withoutMargin(item: EntryItem): EntryItem {
  const next = { ...item };
  delete next.marginPercent;
  delete next.marginCalories;
  return next;
}

function ItemRow({ item, onSave, onDelete }: {
  item: EntryItem;
  onSave: (calories: number, protein: number) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [cal, setCal] = useState('');
  const [prot, setProt] = useState('');

  const start = () => {
    setCal(String(item.calories));
    setProt(String(item.protein));
    setEditing(true);
  };
  const calN = parseNum(cal);
  const protN = parseNum(prot);
  const valid = calN !== null && calN >= 0 && protN !== null && protN >= 0;

  return (
    <li className="flex gap-3 py-2.5 border-b border-border last:border-b-0">
      <div className="flex-1 min-w-0">
        <div className="font-medium">
          {item.name}
          {item.libraryItemId && <span className="badge" title="מהמאגר האישי"><Book size={12} /> מאגר</span>}
          {item.editedByUser && <span className="badge badge-edit">נערך</span>}
        </div>
        {item.quantity && <div className="text-[0.85rem] text-muted">{item.quantity}</div>}
        {item.assumption && <div className="text-[0.8rem] text-faint mt-0.5">{item.assumption}</div>}
        {!!item.marginCalories && (
          <div className="flex flex-wrap items-center gap-x-1.5 text-[0.8rem] text-faint mt-0.5">
            <span>כולל מרווח ביטחון של {item.marginPercent}% (+{fmtInt(item.marginCalories)})</span>
            <button
              className="link-btn"
              onClick={() => onSave(item.calories - (item.marginCalories ?? 0), item.protein)}
            >
              בלי מרווח
            </button>
          </div>
        )}
        {item.calories > CALORIE_WARNING && (
          <div className="flex gap-1 items-center text-[0.8rem] text-warn mt-0.5"><Warn /> ערך גבוה במיוחד, כדאי לבדוק</div>
        )}
      </div>
      {editing ? (
        <div className="flex flex-col gap-1.5 items-end flex-none">
          <label className="flex items-center gap-1.5 text-[0.85rem] text-muted">
            <span>קלוריות</span>
            <input className="input input-sm num" inputMode="numeric" value={cal} autoFocus onChange={(e) => setCal(e.target.value)} />
          </label>
          <label className="flex items-center gap-1.5 text-[0.85rem] text-muted">
            <span>חלבון</span>
            <input className="input input-sm num" inputMode="decimal" value={prot} onChange={(e) => setProt(e.target.value)} />
          </label>
          <div className="flex gap-1.5">
            <button className="btn btn-sm" onClick={() => setEditing(false)}>ביטול</button>
            <button
              className="btn btn-sm btn-primary"
              disabled={!valid}
              onClick={() => { onSave(Math.round(calN!), round1(protN!)); setEditing(false); }}
            >
              שמירה
            </button>
          </div>
        </div>
      ) : (
        <div className="text-end flex-none">
          <div className="num font-semibold">{fmtInt(item.calories)}</div>
          <div className="num text-[0.8rem] text-muted">{fmt1(item.protein)} ג׳ חלבון</div>
          <div className="flex justify-end gap-0.5 mt-0.5">
            <button className="icon-btn icon-btn-sm" aria-label="עריכה" onClick={start}><Pencil /></button>
            <button className="icon-btn icon-btn-sm" aria-label="מחיקת פריט" onClick={onDelete}><Trash /></button>
          </div>
        </div>
      )}
    </li>
  );
}

/** Asks the AI to work an entry out again from what the user says is wrong with it. */
function CorrectionForm({ onSubmit, onCancel }: { onSubmit: (note: string) => void; onCancel: () => void }) {
  const [note, setNote] = useState('');
  return (
    <form
      className="mt-3 flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (note.trim()) onSubmit(note.trim());
      }}
    >
      <label className="flex flex-col gap-1 text-[0.9rem] font-medium">
        מה לא מדויק?
        <textarea
          className="input font-normal"
          rows={2}
          maxLength={MAX_CORRECTION_LENGTH}
          autoFocus
          placeholder="למשל: בעצם זה היה יותר מ-3 כפות"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="text-[0.8rem] text-muted">ה-AI יקבל את מה שכתבת, את החישוב הנוכחי ואת התיקון, ויחשב מחדש.</div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={onCancel}>ביטול</button>
        <button type="submit" className="btn btn-primary" disabled={!note.trim()}>שליחה</button>
      </div>
    </form>
  );
}

export function EntryCard({ entry, expanded, highlight, onToggle, onCorrect }: {
  entry: Entry;
  expanded: boolean;
  highlight: boolean;
  onToggle: () => void;
  /** Sends a correction to the AI; unset when the entry can't be corrected now (no text, or already on its way). */
  onCorrect?: (note: string) => void;
}) {
  const { library, actions } = useStore();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteItemId, setDeleteItemId] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [mismatch, setMismatch] = useState<Mismatch | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [highlight]);

  const saveItem = (item: EntryItem, calories: number, protein: number) => {
    // Calories set by hand (or the margin removed) are exact: the item no longer carries a margin.
    const items = entry.items.map((i) => {
      if (i.id !== item.id) return i;
      const next = { ...i, calories, protein, editedByUser: true };
      return calories === i.calories ? next : withoutMargin(next);
    });
    actions.updateEntry({ ...entry, items });
    if (calories === item.calories) return;

    // Calories were corrected by hand → offer to remember the value in the library.
    const existing = item.libraryItemId ? library.find((l) => l.id === item.libraryItemId) : undefined;
    const basis = `${item.quantity || item.name} = ${fmtInt(calories)} קלוריות`;
    if (!existing) {
      const per = perUnitFrom(item.quantity, calories, protein);
      const draft: LibraryDraft = { name: item.name, aliases: [], ...per, ...(entry.mealType ? { mealTypes: [entry.mealType] } : {}) };
      setSuggestion({ itemId: item.id, draft, isUpdate: false, basis });
      return;
    }
    // An item with variants: only the variant eaten can take the value.
    if (existing.variants?.length && !existing.variants.some((v) => v.id === item.variantId)) return;
    // The library item keeps its unit. A quantity that doesn't convert to it for certain changes nothing
    // until the user says how.
    const values = perLibraryUnit(item.quantity, calories, protein, existing.unit);
    if (values) setSuggestion({ itemId: item.id, draft: updateDraft(existing, item.variantId, values), isUpdate: true, basis });
    else setMismatch({ item: { ...item, calories, protein }, libItem: existing });
  };

  const saveToLibrary = (libItem: LibraryItem) => {
    actions.upsertLibraryItem(libItem);
    if (suggestion) {
      const items = entry.items.map((i): EntryItem => {
        if (i.id !== suggestion.itemId) return i;
        const next: EntryItem = { ...i, libraryItemId: libItem.id };
        // A variant id belongs to the item it was linked to before.
        if (libItem.id !== i.libraryItemId) delete next.variantId;
        return next;
      });
      actions.updateEntry({ ...entry, items });
    }
    setSuggestion(null);
  };

  const setTime = (time: string | null) => {
    const next: Entry = { ...entry };
    if (time) next.eatenAt = atTime(entry.date, time);
    else delete next.eatenAt;
    actions.updateEntry(next);
  };

  /** A planned entry was eaten: it counts from now on. Without a time of its own, it takes now's, if now is on its day. */
  const confirmEaten = () => {
    const next: Entry = { ...entry };
    delete next.planned;
    const now = new Date();
    if (!next.eatenAt && toDateKey(now) === entry.date) next.eatenAt = now.toISOString();
    actions.updateEntry(next);
  };

  const total = entryCalories(entry);
  // A time on another day (an entry logged the day before, or for an earlier day) isn't shown.
  const time = toDateKey(new Date(entryTime(entry))) === entry.date ? timeLabel(entryTime(entry)) : null;
  const canConfirm = entry.planned && entry.date <= todayKey();
  // Older entries' titles may still start with the meal ("ארוחת בוקר: ...").
  const title = withoutMealPrefix(entry.title);
  // Items deleted from the library since then aren't listed.
  const addedNames = entry.items.flatMap((i) => {
    const lib = i.addedToLibrary ? library.find((l) => l.id === i.libraryItemId) : undefined;
    return lib ? [lib.name] : [];
  });

  return (
    <div ref={ref} className={`bg-surface border border-border rounded-app shadow-app overflow-hidden transition-colors duration-[0.6s] ease-in-out ${entry.planned ? 'border-dashed' : ''} ${highlight ? 'bg-flash' : ''}`}>
      <button className="flex items-baseline gap-2.5 w-full border-0 bg-transparent px-3.5 py-[13px] text-start cursor-pointer" onClick={onToggle} aria-expanded={expanded}>
        <span className="flex-1 font-medium min-w-0">
          {title}
          {entry.planned && <span className="badge badge-edit">מתוכנן</span>}
        </span>
        {time && <span className="num text-faint text-[0.85rem]">{time}</span>}
        <span className={`num font-semibold min-w-[3.2em] text-end ${entry.planned ? 'text-muted' : ''}`}>{fmtInt(total)}</span>
      </button>
      {canConfirm && (
        <div className="flex items-center justify-between gap-2 px-3.5 pb-3 -mt-1">
          <span className="text-muted text-[0.85rem]">עוד לא נספר. אכלת?</span>
          <button className="btn btn-sm btn-primary" onClick={confirmEaten}><Check size={16} /> אכלתי</button>
        </div>
      )}

      {expanded && (
        <div className="px-3.5 pb-3 border-t border-border">
          {entry.originalText && <div className="mt-2.5 text-muted text-[0.85rem] whitespace-pre-wrap">{entry.originalText}</div>}
          {entry.clarifications?.length ? (
            <ul className="m-0 mt-1.5 p-0 list-none text-[0.8rem] text-muted [&_b]:font-medium [&_b]:text-text">
              {entry.clarifications.map((c, i) => (
                <li key={i}>{c.question} <b>{c.answer}</b></li>
              ))}
            </ul>
          ) : null}
          {entry.corrections?.length ? (
            <ul className="m-0 mt-1.5 p-0 list-none text-[0.8rem] text-muted [&_b]:font-medium [&_b]:text-text">
              {entry.corrections.map((c, i) => (
                <li key={i} className="whitespace-pre-wrap">תיקון: <b>{c}</b></li>
              ))}
            </ul>
          ) : null}
          <ul className="list-none m-0 mt-2 p-0">
            {entry.items.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                onSave={(c, p) => saveItem(item, c, p)}
                onDelete={() => setDeleteItemId(item.id)}
              />
            ))}
          </ul>
          {entry.items.length === 0 && <div className="text-muted text-[0.85rem]">אין פריטים ברישום הזה.</div>}
          <div className="flex items-center gap-2 mt-2 text-[0.85rem] text-muted chips-sm">
            שעה
            <TimeChip value={entry.eatenAt ? clockTime(entry.eatenAt) : null} onChange={setTime} emptyLabel={time ?? 'בלי שעה'} />
          </div>
          {entry.computedLocally && (
            <div className="flex items-center gap-1 mt-2 text-[0.8rem] text-muted"><Book size={12} /> חושב מהמאגר, בלי AI</div>
          )}
          {addedNames.length > 0 && (
            <div className="flex items-center gap-1 mt-2 text-[0.8rem] text-muted"><Book size={12} /> נוסף למאגר: {addedNames.join(', ')}</div>
          )}
          {correcting && onCorrect ? (
            <CorrectionForm
              onCancel={() => setCorrecting(false)}
              onSubmit={(note) => { setCorrecting(false); onCorrect(note); }}
            />
          ) : (
            <div className="row-end">
              {onCorrect && (
                <button className="btn" onClick={() => setCorrecting(true)}>
                  <Refresh /> תיקון החישוב
                </button>
              )}
              <button className="btn btn-ghost-danger" onClick={() => setConfirmDelete(true)}>
                <Trash /> מחיקת הרישום
              </button>
            </div>
          )}
        </div>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="למחוק את הרישום?"
          message={`"${title}" (${fmtInt(total)} קלוריות) יימחק.`}
          confirmLabel="מחיקה"
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => { setConfirmDelete(false); actions.deleteEntry(entry.id); }}
        />
      )}

      {deleteItemId && (
        // Deleting the only item deletes the entry, rather than leaving an empty one at 0 calories.
        entry.items.length <= 1 ? (
          <ConfirmDialog
            title="למחוק את הרישום?"
            message={`זה הפריט היחיד, אז "${title}" יימחק כולו.`}
            confirmLabel="מחיקה"
            danger
            onCancel={() => setDeleteItemId(null)}
            onConfirm={() => { setDeleteItemId(null); actions.deleteEntry(entry.id); }}
          />
        ) : (
          <ConfirmDialog
            title="למחוק את הפריט?"
            message={entry.items.find((i) => i.id === deleteItemId)?.name}
            confirmLabel="מחיקה"
            danger
            onCancel={() => setDeleteItemId(null)}
            onConfirm={() => {
              // Marked as changed by hand, so recalculating the day doesn't bring the item back.
              actions.updateEntry({ ...entry, items: entry.items.filter((i) => i.id !== deleteItemId), editedByUser: true });
              setDeleteItemId(null);
            }}
          />
        )
      )}

      {mismatch && (
        <MismatchDialog
          mismatch={mismatch}
          onClose={() => setMismatch(null)}
          onAmount={(units, amountText) => {
            const { item, libItem } = mismatch;
            const values = { caloriesPerUnit: Math.round(item.calories / units), proteinPerUnit: round1(item.protein / units) };
            setMismatch(null);
            setSuggestion({
              itemId: item.id,
              draft: updateDraft(libItem, item.variantId, values),
              isUpdate: true,
              basis: `${item.quantity || item.name} (${amountText}) = ${fmtInt(item.calories)} קלוריות`,
            });
          }}
          onSeparate={() => {
            const { item, libItem } = mismatch;
            const per = perUnitFrom(item.quantity, item.calories, item.protein);
            // A different name, so the AI doesn't confuse the two items.
            const name = item.name.trim() === libItem.name.trim() ? `${item.name} (${per.unit})` : item.name;
            setMismatch(null);
            setSuggestion({
              itemId: item.id,
              draft: { name, aliases: [], ...per, ...(entry.mealType ? { mealTypes: [entry.mealType] } : {}) },
              isUpdate: false,
              basis: `${item.quantity || item.name} = ${fmtInt(item.calories)} קלוריות`,
            });
          }}
        />
      )}

      {suggestion && (
        <Dialog title={suggestion.isUpdate ? 'לעדכן במאגר?' : 'לשמור במאגר?'} onClose={() => setSuggestion(null)}>
          <p className="hint">
            חושב לפי: {suggestion.basis}. בפעם הבאה ה-AI ישתמש בערך הזה.
          </p>
          <LibraryItemForm
            initial={suggestion.draft}
            submitLabel={suggestion.isUpdate ? 'עדכון' : 'שמירה'}
            cancelLabel="דילוג"
            onSubmit={saveToLibrary}
            onCancel={() => setSuggestion(null)}
          />
        </Dialog>
      )}
    </div>
  );
}
