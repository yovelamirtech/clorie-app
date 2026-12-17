import { useState } from 'react';
import type { Entry, LibraryItem } from '../types';
import { mealByTime } from '../utils/meals';
import { fmt1, fmtInt, parseNum, round1, uid } from '../utils/common';
import { atTime, todayKey } from '../utils/dates';
import { partMeasure, partName, partRow, portionEntry, type PortionPart } from '../utils/portion';
import { Dialog } from './Dialog';
import { LibraryPicker, PickedFood } from './LibraryPicker';
import { TimeChip } from './TimeChip';

type Props = {
  date: string;
  library: LibraryItem[];
  onSubmit: (entry: Entry) => void;
  onCancel: () => void;
};

/**
 * Adds an entry without the AI: foods from the library, each in an amount the user types in its unit;
 * or a name with calories and protein typed in by hand.
 */
export function ManualEntryForm({ date, library, onSubmit, onCancel }: Props) {
  const [name, setName] = useState('');
  const [cal, setCal] = useState('');
  const [protein, setProtein] = useState('');
  const [time, setTime] = useState<string | null>(null);
  const [parts, setParts] = useState<PortionPart[]>([]);
  const [amounts, setAmounts] = useState<string[]>([]);

  const calN = parseNum(cal);
  const protN = parseNum(protein);
  const rows = parts.map((p, i) => partRow(p, parseNum(amounts[i] ?? '') ?? 0));
  const fromLibrary = parts.length > 0;
  const valid = fromLibrary
    ? amounts.every((a) => (parseNum(a) ?? 0) > 0)
    : name.trim() && calN !== null && calN >= 0 && (protein.trim() === '' || (protN !== null && protN >= 0));

  const submit = () => {
    if (!valid) return;
    const createdAt = new Date();
    const eatenAt = time ? atTime(date, time) : undefined;
    const mealType = mealByTime(new Date(eatenAt ?? createdAt));
    if (fromLibrary) {
      onSubmit({ ...portionEntry(parts, rows, date, createdAt, mealType), ...(eatenAt ? { eatenAt } : {}) });
      return;
    }
    const title = name.trim();
    onSubmit({
      id: uid(),
      date,
      createdAt: createdAt.toISOString(),
      originalText: '',
      title,
      items: [{ id: uid(), name: title, quantity: '', calories: Math.round(calN!), protein: protN !== null ? round1(protN) : 0 }],
      mealType,
      ...(eatenAt ? { eatenAt } : {}),
      ...(date > todayKey() ? { planned: true } : {}),
    });
  };

  const remove = (i: number) => {
    setParts(parts.filter((_, j) => j !== i));
    setAmounts(amounts.filter((_, j) => j !== i));
  };

  return (
    <Dialog title="הוספת רישום" onClose={onCancel}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {fromLibrary ? (
          <ul className="list-none m-0 p-0 flex flex-col gap-2">
            {parts.map((p, i) => (
              <li key={p.item.id} className="border border-border rounded-app px-3 py-2.5">
                <PickedFood part={p} onVariant={(v) => setParts(parts.map((x, j) => (j === i ? { ...x, variant: v } : x)))} onRemove={() => remove(i)} />
                <div className="flex items-center gap-2 mt-1.5">
                  <input
                    className="input input-sm num"
                    inputMode="decimal"
                    autoFocus={i === parts.length - 1}
                    aria-label={`כמה ${partName(p)}`}
                    value={amounts[i] ?? ''}
                    onChange={(e) => setAmounts(amounts.map((a, j) => (j === i ? e.target.value : a)))}
                  />
                  <span className="flex-1 min-w-0">{partMeasure(p).label}</span>
                  <span className="text-muted text-[0.85rem] whitespace-nowrap">
                    <span className="num">{fmtInt(rows[i].calories)}</span> קל׳ · <span className="num">{fmt1(rows[i].protein)}</span> ג׳ חלבון
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <label className="flex flex-col gap-1 text-[0.9rem] font-medium [&_.input]:font-normal">
              שם
              <input className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder="חטיף חלבון" />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1 text-[0.9rem] font-medium [&_.input]:font-normal">
                קלוריות
                <input className="input num" inputMode="numeric" value={cal} onChange={(e) => setCal(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-[0.9rem] font-medium [&_.input]:font-normal">
                חלבון (ג׳) <span className="text-muted">אופציונלי</span>
                <input className="input num" inputMode="decimal" value={protein} onChange={(e) => setProtein(e.target.value)} />
              </label>
            </div>
          </>
        )}

        <div className="flex flex-col gap-1 text-[0.9rem] font-medium [&_.input]:font-normal">
          {fromLibrary ? 'להוסיף עוד מהמאגר' : 'או מהמאגר, בכמות שתכתוב'}
          <LibraryPicker
            library={library}
            exclude={parts.map((p) => p.item.id)}
            placeholder="חיפוש מאכל ששמור במאגר"
            onPick={(item) => {
              setParts([...parts, { item, variant: item.variants?.find((v) => v.caloriesPerUnit > 0) }]);
              setAmounts([...amounts, '']);
            }}
          />
        </div>

        {fromLibrary && (
          <p className="m-0 font-semibold">
            סה״כ <span className="num">{fmtInt(rows.reduce((s, r) => s + r.calories, 0))}</span> קלוריות ·{' '}
            <span className="num">{fmt1(rows.reduce((s, r) => s + r.protein, 0))}</span> ג׳ חלבון
          </p>
        )}

        <div className="flex items-center gap-2 text-[0.9rem] font-medium chips-sm">
          שעה
          <TimeChip value={time} onChange={setTime} emptyLabel={date === todayKey() ? 'עכשיו' : 'בלי שעה'} />
        </div>
        <div className="flex flex-wrap justify-end gap-2 mt-4">
          <button type="button" className="btn" onClick={onCancel}>ביטול</button>
          <button type="submit" className="btn btn-primary" disabled={!valid}>הוספה</button>
        </div>
      </form>
    </Dialog>
  );
}
