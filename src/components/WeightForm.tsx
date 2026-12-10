import { useState } from 'react';
import { fmt1, parseNum } from '../utils/common';
import { dayLabel } from '../utils/dates';
import { Dialog } from './Dialog';

type Props = {
  date: string;
  current?: number; // the weight already logged on this day
  previous?: number; // the latest weight before this day, as a hint
  onSave: (kg: number) => void;
  onDelete: () => void;
  onCancel: () => void;
};

export const MIN_KG = 20;
export const MAX_KG = 400;

/** Logs the body weight on a day, or changes or removes it. */
export function WeightForm({ date, current, previous, onSave, onDelete, onCancel }: Props) {
  const [text, setText] = useState(current !== undefined ? String(current) : '');
  const kg = parseNum(text);
  const valid = kg !== null && kg >= MIN_KG && kg <= MAX_KG;

  return (
    <Dialog title={`משקל: ${dayLabel(date)}`} onClose={onCancel}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onSave(Math.round(kg * 100) / 100);
        }}
      >
        <label className="flex flex-col gap-1 text-[0.9rem] font-medium [&_.input]:font-normal">
          משקל (ק״ג)
          <input
            className="input num"
            inputMode="decimal"
            autoFocus
            value={text}
            placeholder={previous !== undefined ? fmt1(previous) : ''}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {previous !== undefined && <p className="hint m-0">בפעם הקודמת: <span className="num">{fmt1(previous)}</span> ק״ג</p>}
        <div className="flex flex-wrap justify-end gap-2 mt-4">
          {current !== undefined && (
            <button type="button" className="btn btn-ghost-danger me-auto" onClick={onDelete}>מחיקה</button>
          )}
          <button type="button" className="btn" onClick={onCancel}>ביטול</button>
          <button type="submit" className="btn btn-primary" disabled={!valid}>שמירה</button>
        </div>
      </form>
    </Dialog>
  );
}
