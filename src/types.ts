import type { AiErrorKind, Correction, MealOption, Question } from './ai';

export type Settings = {
  dailyTarget: number | null; // null = not set yet
  apiKey: string; // stored locally only, never in backups
  provider?: string; // AI provider the key and model belong to (e.g. "gemini")
  model: string;
  relayUrl?: string; // retry relay (worker/); empty = call the AI provider directly from the browser
  relayToken?: string; // the relay's password (APP_TOKEN); stored locally only, never in backups
  onboardingDone: boolean;
};

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

/** A usual serving of some library foods eaten together, as the AI gave it: each food's amount in its unit at the time. */
export type TypicalPortion = { itemId: string; unit: string; amount: number }[];

/** One version of a food whose value depends on its size or where it's from ("קטן", "ביתי", "מקדונלדס"). */
export type LibraryVariant = {
  id: string;
  label: string;
  caloriesPerUnit: number; // per the item's unit, like the item's own value
  proteinPerUnit?: number;
  unverified?: boolean; // added automatically from an AI estimate; cleared when the user saves the item
};

export type LibraryItem = {
  id: string;
  name: string;
  aliases: string[];
  unit: string;
  caloriesPerUnit: number;
  proteinPerUnit?: number;
  note?: string;
  mealTypes?: MealType[]; // meals this food fits; undefined = not classified yet
  mealTypesByUser?: boolean; // set by hand: the AI no longer changes mealTypes
  unverified?: boolean; // added automatically from an AI estimate; cleared when the user saves it in the form
  /** Versions of a food that isn't always the same. When set, caloriesPerUnit/proteinPerUnit are the first one's. */
  variants?: LibraryVariant[];
  updatedAt: string; // ISO
};

export type EntryItem = {
  id: string;
  name: string;
  quantity: string;
  calories: number;
  protein: number;
  assumption?: string;
  marginPercent?: number; // safety margin the AI added, included in calories; unset = none
  marginCalories?: number;
  libraryItemId?: string;
  variantId?: string; // which of the library item's variants
  editedByUser?: boolean;
  addedToLibrary?: boolean; // this entry added libraryItemId to the library automatically
};

export type Clarification = { question: string; answer: string };

export type Entry = {
  id: string;
  date: string; // "YYYY-MM-DD", device local time
  createdAt: string; // ISO
  originalText: string;
  title: string;
  items: EntryItem[];
  clarifications?: Clarification[];
  corrections?: string[]; // what the user said about the AI's earlier estimates, oldest first; sent again on a recalculation
  mealType?: MealType; // not shown in the diary; feeds the library's meal types
  computedLocally?: boolean; // worked out from the library alone, without the AI (quick picks, and older entries)
  eatenAt?: string; // ISO; a time the user gave. Unset = createdAt
  planned?: boolean; // logged ahead for tomorrow: not counted until the user confirms they ate it
  editedByUser?: boolean; // the user deleted an item by hand (edited items are marked on the item itself)
};

/** The body weight the user logged on a day; at most one per day. */
export type WeightEntry = {
  date: string; // "YYYY-MM-DD"
  kg: number;
  updatedAt: string; // ISO; the newer one wins when merging a backup
};

/** Relay progress of a queued request. */
export type RelayProgress = {
  accepted: boolean; // the relay holds the job and retries it on its own
  attempts: number;
  nextAttemptAt?: number; // ms epoch
  lastError?: string;
  offline?: boolean; // couldn't reach the relay on the last try
};

/** A message on its way to becoming an entry. Kept in IndexedDB, so it survives closing the app. */
export type QueueItem = {
  id: string;
  text: string;
  date: string; // day the entry is for
  createdAt: string; // ISO
  answers?: Clarification[];
  eatenAt?: string; // ISO; a time the user gave (queued before meal tags replaced the time)
  mealType?: MealType; // the meal the user marked
  planned?: boolean; // sent for tomorrow; the entry is saved as planned
  recalcOf?: string; // id of the entry this recalculates; its result replaces that entry's items
  correction?: Correction; // the entry's corrections; with `previous` set, this is the user correcting it now
  skipLibrary?: string[]; // unverified library items that entry added: left out of the request, then updated
} & (
  | {
      phase: 'loading';
      attempt: string; // id of this try; also the relay job id, set before sending so a resend is idempotent
      relay?: RelayProgress;
    }
  | { phase: 'clarify'; questions: Question[] }
  | { phase: 'error'; error: { kind: AiErrorKind; message: string; detail?: string } }
);

/** A library classification request waiting on the relay. */
export type ClassifyJob = { id: string; itemIds: string[]; sentAt?: string; relay?: RelayProgress };

export type SuggestMode = 'library' | 'new';

/** A meal-suggestion request waiting on the relay; what's needed to rebuild it if the relay lost it. */
export type SuggestJob = {
  id: string; // relay job id
  mode: SuggestMode;
  eatenToday: string[];
  exclude: string[];
  relay?: RelayProgress;
};

/** The latest meal suggestions for today, kept so they can arrive while the app is closed. */
export type SuggestState = {
  date: string; // the day they're for; another day's suggestions are dropped
  meal: MealType;
  budget: number; // as worked out when requested
  reserved: Exclude<MealType, 'snack'>[]; // later meals the budget kept room for
  remaining: number;
  options: MealOption[];
  seen: boolean; // the user has looked at the current options
  job?: SuggestJob;
  error?: { message: string; mode: SuggestMode };
};

/** AI requests in progress that aren't tied to a diary message. Kept in IndexedDB, never in backups. */
export type AiJobs = { classify?: ClassifyJob; suggest?: SuggestState };

export type Tab = 'today' | 'week' | 'library' | 'settings';
