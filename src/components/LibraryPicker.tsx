import { useState } from 'react';
import type { LibraryItem, LibraryVariant } from '../types';
import { findPortionFoods, type PortionPart } from '../utils/portion';
import { Close } from './Icons';

/** Most search results shown at once. */
const MAX_MATCHES = 6;

type Props = {
  library: LibraryItem[];
  exclude: string[]; // item ids already picked
  placeholder: string;
  onPick: (item: LibraryItem) => void;
};

/** A search box over the library's foods (those with calories), listing matches to pick one. */
export function LibraryPicker({ library, exclude, placeholder, onPick }: Props) {
  const [query, setQuery] = useState('');
  const found = findPortionFoods(library, query, exclude, MAX_MATCHES);
  return (
    <div>
      <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={placeholder} aria-label="חיפוש במאגר" />
      {query.trim() && (
        <ul className="list-none mt-1.5 p-0 flex flex-col">
          {found.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="w-full text-start px-2 py-2 border-0 border-b border-border bg-transparent cursor-pointer"
                onClick={() => {
                  setQuery('');
                  onPick(item);
                }}
              >
                {item.name} <span className="text-muted text-[0.85rem]">· {item.unit}</span>
              </button>
            </li>
          ))}
          {!found.length && <li className="hint">לא נמצא במאגר.</li>}
        </ul>
      )}
    </div>
  );
}

/** A picked food's name with a remove button, and its variants to choose from when it has a few. */
export function PickedFood({ part, onVariant, onRemove }: { part: PortionPart; onVariant: (v: LibraryVariant) => void; onRemove: () => void }) {
  const variants = part.item.variants?.filter((v) => v.caloriesPerUnit > 0) ?? [];
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="flex-1 min-w-0 font-semibold">{part.item.name}</span>
        <button type="button" className="icon-btn icon-btn-sm" aria-label={`הסרת ${part.item.name}`} onClick={onRemove}>
          <Close size={16} />
        </button>
      </div>
      {variants.length > 1 && (
        <div className="flex flex-wrap gap-1.5 mt-1 chips-sm" role="group" aria-label={`סוג של ${part.item.name}`}>
          {variants.map((v) => (
            <button
              key={v.id}
              type="button"
              className={`chip ${part.variant?.id === v.id ? 'chip-on' : ''}`}
              aria-pressed={part.variant?.id === v.id}
              onClick={() => onVariant(v)}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
