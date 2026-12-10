import { useState } from 'react';
import { addDays, fromDateKey, toDateKey, todayKey } from '../utils/dates';
import { Dialog } from './Dialog';
import { ChevronLeft, ChevronRight } from './Icons';

type Props = {
  value: string;
  min: string;
  max: string;
  onPick: (d: string) => void;
  onClose: () => void;
};

const WEEKDAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const monthFmt = new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', year: 'numeric' });

/** "YYYY-MM-01" of the month a day key is in. */
const monthOf = (key: string) => `${key.slice(0, 7)}-01`;
const shiftMonth = (month: string, by: number) => {
  const d = fromDateKey(month);
  d.setMonth(d.getMonth() + by);
  return toDateKey(d);
};

/** A month calendar in a sheet, for jumping to any day from `min` to `max`. */
export function DayPicker({ value, min, max, onPick, onClose }: Props) {
  const [month, setMonth] = useState(() => monthOf(value));
  const today = todayKey();

  // Blank cells before the 1st, so it falls under its weekday (Sunday first).
  const lead = fromDateKey(month).getDay();
  const days: string[] = [];
  for (let d = month; d.slice(0, 7) === month.slice(0, 7); d = addDays(d, 1)) days.push(d);

  const canPrev = month > monthOf(min);
  const canNext = month < monthOf(max);

  return (
    <Dialog title="בחירת יום" onClose={onClose}>
      <div className="flex items-center justify-between mb-2">
        {/* RTL: the right arrow goes back in time */}
        <button className="icon-btn" aria-label="חודש קודם" disabled={!canPrev} onClick={() => setMonth(shiftMonth(month, -1))}>
          <ChevronRight />
        </button>
        <div className="font-semibold" aria-live="polite">{monthFmt.format(fromDateKey(month))}</div>
        <button className="icon-btn" aria-label="חודש הבא" disabled={!canNext} onClick={() => setMonth(shiftMonth(month, 1))}>
          <ChevronLeft />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((w) => (
          <div key={w} className="text-muted text-[0.8rem] py-1" aria-hidden="true">{w}</div>
        ))}
        {Array.from({ length: lead }, (_, i) => <div key={`lead-${i}`} />)}
        {days.map((d) => {
          const selected = d === value;
          return (
            <button
              key={d}
              className={`num h-10 rounded-[10px] border-0 cursor-pointer disabled:opacity-30 disabled:cursor-default ${
                selected ? 'bg-accent text-on-accent font-semibold' : d === today ? 'bg-accent-soft text-accent-strong font-semibold' : 'bg-transparent'
              }`}
              aria-label={dayFmt.format(fromDateKey(d))}
              aria-pressed={selected}
              disabled={d < min || d > max}
              onClick={() => onPick(d)}
            >
              {Number(d.slice(8))}
            </button>
          );
        })}
      </div>
      <div className="flex justify-end gap-2 mt-4">
        <button className="btn" onClick={onClose}>ביטול</button>
        <button className="btn" onClick={() => onPick(today)}>היום</button>
      </div>
    </Dialog>
  );
}
