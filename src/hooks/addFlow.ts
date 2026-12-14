import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AiError,
  FALL_BACK_ON,
  MAX_CORRECTIONS,
  MAX_CORRECTION_LENGTH,
  analyzeFood,
  buildAnalyzeRequestChain,
  nextModelInChain,
  parseAnalyzeResponse,
  type Correction,
  type FoodResult,
} from '../ai';
import { RelayError, deleteJob, getJob, putJob, relayConfig } from '../services/relay';
import { describeRelayFailure } from '../services/relayJobs';
import { refreshStale, withAutoLibrary } from '../utils/autoLibrary';
import { learnMealType, mealByTime, mealHintFor } from '../utils/meals';
import { useStore } from '../store/store';
import type { Clarification, Entry, LibraryItem, MealType, QueueItem } from '../types';
import { uid } from '../utils/common';
import { todayKey } from '../utils/dates';

type Loading = Extract<QueueItem, { phase: 'loading' }>;

/** The parts of a queue item that stay the same through every phase. */
const base = ({ id, text, date, createdAt, eatenAt, mealType, planned, recalcOf, correction, skipLibrary }: QueueItem) => ({
  id,
  text,
  date,
  createdAt,
  ...(eatenAt ? { eatenAt } : {}),
  ...(mealType ? { mealType } : {}),
  ...(planned ? { planned } : {}),
  ...(recalcOf ? { recalcOf } : {}),
  ...(correction ? { correction } : {}),
  ...(skipLibrary?.length ? { skipLibrary } : {}),
});

/** An entry the AI worked out from its text that the user hasn't changed by hand, so it can be recalculated. */
export const canRecalc = (e: Entry) =>
  !!e.originalText.trim() && !e.computedLocally && !e.editedByUser && !e.items.some((i) => i.editedByUser);

/** An entry the user can correct: one the AI worked out, or can work out, from its text. */
export const canCorrect = (e: Entry) => !!e.originalText.trim();

/** A request that the user's correction of an entry sent: its result replaces the entry even if it was changed by hand. */
const isCorrection = (item: QueueItem) => !!item.correction?.previous;

/** The library sent with a request: without the stale items a recalculation leaves out. */
const libraryFor = (item: QueueItem, library: LibraryItem[]) =>
  item.skipLibrary?.length ? library.filter((l) => !item.skipLibrary!.includes(l.id)) : library;

/** How often waiting requests are checked while the app is open. */
const TICK_MS = 5000;


const toError = (e: unknown) => {
  const err = e instanceof AiError ? e : new AiError('invalid', String(e));
  return { kind: err.kind, message: err.message, detail: err.detail };
};

/**
 * The add flow: send → (clarify →) save, or an error card with "נסה שוב".
 * Messages wait in a persistent queue, so several can be on their way at once. With a relay set in
 * settings, the relay keeps retrying a request until the API answers, even while the app is closed;
 * the app collects the answer the next time it's open.
 */
export function useAddFlow() {
  const { settings, library, entries, queue, actions } = useStore();
  const [draft, setDraft] = useState('');
  const [lastAddedId, setLastAddedId] = useState<string | null>(null);

  // Keep the latest store values for async callbacks.
  const latest = useRef({ settings, library, entries, queue, actions });
  latest.current = { settings, library, entries, queue, actions };
  const inFlight = useRef(new Set<string>());

  /** Replace the item if it's still on this attempt (it may have been cancelled meanwhile). */
  const replace = useCallback((item: Loading, next: QueueItem | null): boolean => {
    let found = false;
    latest.current.actions.updateQueue((q) =>
      q.flatMap((x) => {
        if (x.id !== item.id || x.phase !== 'loading' || x.attempt !== item.attempt) return [x];
        found = true;
        return next ? [next] : [];
      }),
    );
    return found;
  }, []);

  /** Turn the API's answer into an entry, a clarification card or an error card. */
  const settle = useCallback(
    (item: Loading, outcome: () => FoodResult) => {
      const { text, date, createdAt, answers, eatenAt, planned } = item;
      let res: FoodResult;
      try {
        res = outcome();
      } catch (e) {
        replace(item, { ...base(item), answers, phase: 'error', error: toError(e) });
        return;
      }
      if (res.status === 'needs_clarification') {
        replace(item, { ...base(item), phase: 'clarify', questions: res.questions });
        return;
      }
      if (!replace(item, null)) return;
      // A meal the user marked wins over the AI's.
      const mealType = item.mealType ?? res.mealType ?? mealByTime(new Date(eatenAt ?? createdAt));
      const { library, entries } = latest.current;
      const old = item.recalcOf ? entries.find((e) => e.id === item.recalcOf) : undefined;
      // The entry was deleted, or changed by hand while it was being recalculated: keep it as it is. The user's
      // own correction is sent from the entry as it is, edits included, so it replaces them.
      if (item.recalcOf && (!old || (!isCorrection(item) && !canRecalc(old)))) return;
      const auto = withAutoLibrary(res.items, libraryFor(item, library), mealType);
      const stale = library.filter((l) => item.skipLibrary?.includes(l.id));
      const { items, added, updated } = old ? refreshStale(auto, stale, old.items) : auto;
      if (old) {
        // A recalculation keeps the entry (its id, time and planned state) and replaces what the AI worked out.
        const next: Entry = { ...old, title: res.title, items, mealType };
        if (answers?.length) next.clarifications = answers;
        if (item.correction?.notes.length) next.corrections = item.correction.notes;
        // The AI has worked out the whole entry again.
        delete next.editedByUser;
        delete next.computedLocally;
        latest.current.actions.updateEntry(next);
      } else {
        const entry: Entry = {
          id: uid(),
          date,
          createdAt,
          originalText: text,
          title: res.title,
          items,
          ...(answers?.length ? { clarifications: answers } : {}),
          mealType,
          ...(eatenAt ? { eatenAt } : {}),
          ...(planned ? { planned: true } : {}),
        };
        latest.current.actions.addEntry(entry);
        setLastAddedId(entry.id);
      }
      const used = new Set(items.flatMap((i) => (i.libraryItemId ? [i.libraryItemId] : [])));
      if (used.size) {
        const changed = new Map(updated.map((u) => [u.id, u]));
        latest.current.actions.updateLibrary((l) => learnMealType([...l.map((x) => changed.get(x.id) ?? x), ...added], used, mealType));
      }
    },
    [replace],
  );

  /** Move a loading item one step forward: send it, or check on it at the relay. */
  const advance = useCallback(
    async (item: Loading) => {
      if (inFlight.current.has(item.attempt)) return;
      // The relay retries on its own schedule; nothing changes there before the next attempt.
      if (item.relay?.accepted && item.relay.nextAttemptAt && Date.now() < item.relay.nextAttemptAt + 2000) return;
      inFlight.current.add(item.attempt);
      try {
        const { settings } = latest.current;
        const library = libraryFor(item, latest.current.library);
        const cfg = { apiKey: settings.apiKey, model: settings.model };
        const hint = mealHintFor(item.date, item.createdAt, item.eatenAt, item.mealType);
        const relay = relayConfig(settings);

        if (!relay) {
          // Every request starts from the configured model; on a rate-limit or overload, step down the
          // fallback chain and retry right away, for this request only — settings aren't touched, so
          // the next request starts from the configured model again.
          let model = cfg.model;
          let res: FoodResult;
          for (;;) {
            try {
              res = await analyzeFood({ ...cfg, model }, item.text, library, hint, item.answers, item.correction);
              break;
            } catch (e) {
              const next = e instanceof AiError && FALL_BACK_ON.has(e.kind) ? nextModelInChain(model) : undefined;
              if (!next) {
                settle(item, () => { throw e; });
                return;
              }
              model = next;
            }
          }
          settle(item, () => res);
          return;
        }

        let status;
        try {
          status = item.relay?.accepted ? await getJob(relay, item.attempt) : null;
          // Unknown to the relay (never arrived, or expired): send it (again).
          status ??= await putJob(relay, item.attempt, buildAnalyzeRequestChain(cfg, item.text, library, hint, item.answers, item.correction));
        } catch (e) {
          if (e instanceof RelayError && e.kind === 'unreachable') {
            const relay = { attempts: 0, accepted: false, ...item.relay, offline: true };
            replace(item, { ...item, relay });
          } else if (e instanceof RelayError && e.kind === 'auth') {
            settle(item, () => { throw new AiError('auth', e.message, 'הסיסמה לשרת הניסיונות החוזרים לא נכונה. כדאי לבדוק אותה בהגדרות.'); });
          } else if (e instanceof RelayError) {
            settle(item, () => { throw new AiError('bad_request', e.message, 'שרת הניסיונות החוזרים דחה את הבקשה.'); });
          } else {
            settle(item, () => { throw e; });
          }
          return;
        }

        if (status.state === 'done') {
          deleteJob(relay, item.attempt);
          const { status: code, body } = status;
          settle(item, () => parseAnalyzeResponse(code, body, libraryFor(item, latest.current.library), item.answers));
        } else {
          replace(item, {
            ...item,
            relay: {
              accepted: true,
              attempts: status.attempts,
              nextAttemptAt: status.nextAttemptAt,
              lastError: describeRelayFailure(status.last),
            },
          });
        }
      } finally {
        inFlight.current.delete(item.attempt);
      }
    },
    [replace, settle],
  );

  // Resume after reopening the app, and keep checking while it's open.
  useEffect(() => {
    const tick = () => {
      for (const item of latest.current.queue) if (item.phase === 'loading') advance(item);
    };
    const onVisible = () => document.visibilityState === 'visible' && tick();
    tick();
    const id = setInterval(tick, TICK_MS);
    window.addEventListener('online', tick);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      window.removeEventListener('online', tick);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [advance]);

  const start = useCallback(
    (item: Omit<QueueItem, 'phase'>, existing: boolean) => {
      const next: Loading = { ...item, phase: 'loading', attempt: uid() };
      actions.updateQueue((q) => (existing ? q.map((x) => (x.id === item.id ? next : x)) : [...q, next]));
      advance(next);
    },
    [actions, advance],
  );

  /** `meal` is the meal the user marked; null = by the time. An entry for tomorrow is planned. */
  const send = useCallback(
    (date: string, meal: MealType | null = null) => {
      const text = draft.trim();
      if (!text) return;
      setDraft('');
      start({
        id: uid(),
        text,
        date,
        createdAt: new Date().toISOString(),
        ...(meal ? { mealType: meal } : {}),
        ...(date > todayKey() ? { planned: true } : {}),
      }, false);
    },
    [draft, start],
  );

  const find = (id: string) => latest.current.queue.find((x) => x.id === id);

  /** Retry after an error, with the same text and answers. */
  const retry = useCallback(
    (id: string) => {
      const item = find(id);
      if (item?.phase !== 'error') return;
      start({ ...base(item), answers: item.answers }, true);
    },
    [start],
  );

  const answer = useCallback(
    (id: string, answers: Clarification[]) => {
      const item = find(id);
      if (item?.phase !== 'clarify') return;
      start({ ...base(item), answers }, true);
    },
    [start],
  );

  /** A request that works out `e` again; its result replaces the entry's items in place. */
  const resend = useCallback(
    (e: Entry, correction?: Correction) => {
      // Foods the entry added to the library that the user hasn't checked are left out, then updated.
      const unverified = new Set(latest.current.library.filter((l) => l.unverified).map((l) => l.id));
      const skip = [...new Set(e.items.flatMap((i) => (i.addedToLibrary && i.libraryItemId && unverified.has(i.libraryItemId) ? [i.libraryItemId] : [])))];
      start({
        id: uid(),
        text: e.originalText,
        date: e.date,
        createdAt: e.createdAt,
        ...(e.eatenAt ? { eatenAt: e.eatenAt } : {}),
        ...(e.mealType ? { mealType: e.mealType } : {}),
        ...(e.planned ? { planned: true } : {}),
        ...(e.clarifications?.length ? { answers: e.clarifications } : {}),
        recalcOf: e.id,
        ...(correction ? { correction } : {}),
        ...(skip.length ? { skipLibrary: skip } : {}),
      }, false);
    },
    [start],
  );

  const busyIds = () => new Set(latest.current.queue.flatMap((q) => (q.recalcOf ? [q.recalcOf] : [])));

  /**
   * Send the day's entries to the AI again (e.g. after a change in how it estimates), each with the answers
   * and corrections it was given. Each result replaces its entry's items in place. Entries changed by hand,
   * entries worked out without the AI and entries already on their way are left out. Returns how many were sent.
   */
  const recalc = useCallback(
    (date: string): number => {
      const busy = busyIds();
      const targets = latest.current.entries.filter((e) => e.date === date && canRecalc(e) && !busy.has(e.id));
      for (const e of targets) resend(e, e.corrections?.length ? { notes: e.corrections.slice(-MAX_CORRECTIONS) } : undefined);
      return targets.length;
    },
    [resend],
  );

  /**
   * The user says what's wrong with an entry's estimate ("בעצם זה היה יותר מ-3 כפות"). The AI works it out
   * again from its text, the estimate as it is now (hand edits included) and everything the user said about it.
   */
  const correct = useCallback(
    (entryId: string, note: string): boolean => {
      const e = latest.current.entries.find((x) => x.id === entryId);
      const text = note.trim().slice(0, MAX_CORRECTION_LENGTH);
      if (!e || !text || !canCorrect(e) || busyIds().has(e.id)) return false;
      const previous = {
        title: e.title,
        items: e.items.map(({ name, quantity, calories, protein, assumption }) => ({
          name, quantity, calories, protein, ...(assumption ? { assumption } : {}),
        })),
      };
      resend(e, { notes: [...(e.corrections ?? []), text].slice(-MAX_CORRECTIONS), previous });
      return true;
    },
    [resend],
  );

  /**
   * Drop the card (a waiting request is withdrawn) and put the text back in the composer. A recalculation
   * is just dropped: its entry stays as it was.
   */
  const cancel = useCallback(
    (id: string) => {
      const item = find(id);
      if (!item) return;
      const relay = relayConfig(latest.current.settings);
      if (item.phase === 'loading' && item.relay?.accepted && relay) deleteJob(relay, item.attempt);
      actions.updateQueue((q) => q.filter((x) => x.id !== id));
      if (!item.recalcOf) setDraft((d) => (d.trim() ? `${d.trimEnd()}\n${item.text}` : item.text));
    },
    [actions],
  );

  const clearLastAdded = useCallback(() => setLastAddedId(null), []);

  return { draft, setDraft, queue, send, recalc, correct, retry, answer, cancel, lastAddedId, clearLastAdded };
}

export type AddFlow = ReturnType<typeof useAddFlow>;
