import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AiJobs, Entry, LibraryItem, QueueItem, Settings } from '../types';
import {
  type AppData,
  type UiPrefs,
  defaultSettings,
  loadAll,
  saveAll,
  saveEntries,
  saveJobs,
  saveLibrary,
  saveQueue,
  saveSettings,
  saveUi,
  saveWeights,
  wipeAll,
} from '../services/db';
import { seedLibrary } from './seed';

type Actions = {
  updateSettings: (patch: Partial<Settings>) => void;
  addEntry: (e: Entry) => void;
  updateEntry: (e: Entry) => void;
  deleteEntry: (id: string) => void;
  upsertLibraryItem: (item: LibraryItem) => void;
  deleteLibraryItem: (id: string) => void;
  /** Applied synchronously to the latest library, for automatic updates of many items at once. */
  updateLibrary: (fn: (l: LibraryItem[]) => LibraryItem[]) => void;
  /** Sets the weight logged on a day, or removes it when `kg` is null. */
  setWeight: (date: string, kg: number | null) => void;
  /** A function gets the latest prefs, for an update that waited on something (like an AI answer). */
  updateUi: (patch: Partial<UiPrefs> | ((ui: UiPrefs) => Partial<UiPrefs>)) => void;
  /** Applied synchronously to the latest queue, so `fn` can also report what it found. */
  updateQueue: (fn: (q: QueueItem[]) => QueueItem[]) => void;
  /** Applied synchronously to the latest jobs, like updateQueue. */
  updateJobs: (fn: (j: AiJobs) => AiJobs) => void;
  replaceAll: (d: AppData) => Promise<void>;
  resetAll: () => Promise<void>;
};

type Store = AppData & { actions: Actions };

const Ctx = createContext<Store | null>(null);

const logErr = (e: unknown) => console.error('IndexedDB write failed', e);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const ref = useRef<AppData | null>(null);

  useEffect(() => {
    loadAll()
      .then((d) => {
        ref.current = d;
        setData(d);
      })
      .catch((e) => setLoadError(String(e)));
  }, []);

  const actions = useMemo<Actions>(() => {
    const cur = () => ref.current!;
    const commit = (next: AppData) => {
      ref.current = next;
      setData(next);
    };
    return {
      updateSettings(patch) {
        const settings = { ...cur().settings, ...patch };
        commit({ ...cur(), settings });
        saveSettings(settings).catch(logErr);
      },
      addEntry(e) {
        const entries = [...cur().entries, e];
        commit({ ...cur(), entries });
        saveEntries(entries).catch(logErr);
      },
      updateEntry(e) {
        const entries = cur().entries.map((x) => (x.id === e.id ? e : x));
        commit({ ...cur(), entries });
        saveEntries(entries).catch(logErr);
      },
      deleteEntry(id) {
        const entries = cur().entries.filter((x) => x.id !== id);
        commit({ ...cur(), entries });
        saveEntries(entries).catch(logErr);
      },
      upsertLibraryItem(item) {
        const exists = cur().library.some((x) => x.id === item.id);
        const library = exists ? cur().library.map((x) => (x.id === item.id ? item : x)) : [...cur().library, item];
        commit({ ...cur(), library });
        saveLibrary(library).catch(logErr);
      },
      deleteLibraryItem(id) {
        const library = cur().library.filter((x) => x.id !== id);
        commit({ ...cur(), library });
        saveLibrary(library).catch(logErr);
      },
      updateLibrary(fn) {
        const library = fn(cur().library);
        commit({ ...cur(), library });
        saveLibrary(library).catch(logErr);
      },
      setWeight(date, kg) {
        const rest = cur().weights.filter((w) => w.date !== date);
        const weights = kg === null ? rest : [...rest, { date, kg, updatedAt: new Date().toISOString() }];
        commit({ ...cur(), weights });
        saveWeights(weights).catch(logErr);
      },
      updateUi(patch) {
        const ui = { ...cur().ui, ...(typeof patch === 'function' ? patch(cur().ui) : patch) };
        commit({ ...cur(), ui });
        saveUi(ui).catch(logErr);
      },
      updateQueue(fn) {
        const queue = fn(cur().queue);
        commit({ ...cur(), queue });
        saveQueue(queue).catch(logErr);
      },
      updateJobs(fn) {
        const jobs = fn(cur().jobs);
        commit({ ...cur(), jobs });
        saveJobs(jobs).catch(logErr);
      },
      async replaceAll(d) {
        await saveAll(d);
        commit(d);
      },
      async resetAll() {
        await wipeAll();
        const fresh: AppData = { settings: defaultSettings(), entries: [], library: seedLibrary(), weights: [], ui: {}, queue: [], jobs: {} };
        await saveAll(fresh);
        commit(fresh);
      },
    };
  }, []);

  if (loadError) return <div className="fatal">שגיאה בטעינת הנתונים: {loadError}</div>;
  if (!data) return null;

  return <Ctx.Provider value={{ ...data, actions }}>{children}</Ctx.Provider>;
}

// The hook stays next to its Provider; this only costs a full reload instead of Fast Refresh in dev.
// eslint-disable-next-line react-refresh/only-export-components
export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}
