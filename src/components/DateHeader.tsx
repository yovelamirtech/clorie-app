import { useState } from 'react';
import { addDays, dayLabel, todayKey, tomorrowKey } from '../utils/dates';
import { DayPicker } from './DayPicker';
import { Calendar, ChevronLeft, ChevronRight } from './Icons';

/** The calendar doesn't go back further than this; the arrows still can. */
const FIRST_DAY = '2026-08-01';

export function DateHeader({ date, onChange }: { date: string; onChange: (d: string) => void }) {
  const [picking, setPicking] = useState(false);
  // Up to tomorrow, for planning a meal ahead.
  const last = tomorrowKey();
  const isLast = date >= last;
  return (
    <div className="flex items-center justify-between mt-1">
      {/* RTL: the right arrow goes back in time */}
      <button
        className="inline-grid place-items-center w-10 h-10 border-0 rounded-xl bg-transparent text-muted cursor-pointer shrink-0 disabled:opacity-30 disabled:cursor-default"
        aria-label="יום קודם"
        onClick={() => onChange(addDays(date, -1))}
      >
        <ChevronRight />
      </button>
      <div className="flex items-center">
        <button
          className="border-0 bg-transparent text-[1.05rem] font-semibold px-3 py-1.5 rounded-[10px] cursor-pointer"
          onClick={() => onChange(todayKey())}
          aria-label="חזרה להיום"
        >
          {dayLabel(date)}
        </button>
        <button className="icon-btn icon-btn-sm" aria-label="בחירת יום מלוח שנה" onClick={() => setPicking(true)}>
          <Calendar />
        </button>
      </div>
      <button
        className="inline-grid place-items-center w-10 h-10 border-0 rounded-xl bg-transparent text-muted cursor-pointer shrink-0 disabled:opacity-30 disabled:cursor-default"
        aria-label="יום הבא"
        disabled={isLast}
        onClick={() => onChange(addDays(date, 1))}
      >
        <ChevronLeft />
      </button>
      {picking && (
        <DayPicker
          value={date}
          min={date < FIRST_DAY ? date : FIRST_DAY}
          max={last}
          onClose={() => setPicking(false)}
          onPick={(d) => {
            setPicking(false);
            onChange(d);
          }}
        />
      )}
    </div>
  );
}
