import { afterEach, describe, it, expect, vi } from 'vitest';
import { buildBackup, exportBackup, mergeBackup, parseBackup, replaceWithBackup, type Backup } from '../src/services/backup';
import type { AppData } from '../src/services/db';
import { withAutoLibrary } from '../src/utils/autoLibrary';
import { toDateKey } from '../src/utils/dates';
import { quickPicks } from '../src/utils/quickPicks';
import type { Entry, LibraryItem, Settings } from '../src/types';

const settings: Settings = {
  dailyTarget: 1800,
  apiKey: 'secret-key',
  provider: 'gemini',
  model: 'gemini-3.8-flash',
  relayUrl: 'https://relay.example.workers.dev',
  relayToken: 'secret-token',
  onboardingDone: true,
};

const libItem = (id: string, updatedAt: string, extra: Partial<LibraryItem> = {}): LibraryItem => ({
  id,
  name: id,
  aliases: [],
  unit: 'יחידה',
  caloriesPerUnit: 100,
  updatedAt,
  ...extra,
});

const entry = (id: string, extra: Partial<Entry> = {}): Entry => ({
  id,
  date: '2026-10-22',
  createdAt: '2026-10-22T08:00:00.000Z',
  originalText: 'ביצה',
  title: 'ביצה',
  items: [{ id: `${id}-1`, name: 'ביצה', quantity: '1', calories: 73, protein: 6.3 }],
  ...extra,
});

const data = (extra: Partial<AppData> = {}): AppData => ({
  settings,
  entries: [entry('e1')],
  library: [libItem('l1', '2026-01-01T00:00:00.000Z')],
  ui: {},
  queue: [],
  jobs: {},
  weights: [],
  ...extra,
});

const weight = (date: string, kg: number, updatedAt = '2026-10-01T08:00:00.000Z') => ({ date, kg, updatedAt });

describe('buildBackup', () => {
  it('leaves the API key and relay password out', () => {
    const b = buildBackup(data());
    expect(b.settings).not.toHaveProperty('apiKey');
    expect(b.settings).not.toHaveProperty('relayToken');
    expect(JSON.stringify(b)).not.toContain('secret');
    expect(b).toMatchObject({ app: 'calories-diary', version: 1 });
  });

  it('round-trips through parseBackup', () => {
    const d = data({ entries: [entry('e1', { mealType: 'breakfast' }), entry('e2', { planned: true, eatenAt: '2026-10-23T10:00:00.000Z' })], library: [libItem('l1', 'x', { mealTypes: ['snack'], unverified: true })], weights: [weight('2026-10-01', 72.4)] });
    const parsed = parseBackup(JSON.stringify(buildBackup(d)));
    expect(parsed.entries).toEqual(d.entries);
    expect(parsed.library).toEqual(d.library);
    expect(parsed.weights).toEqual(d.weights);
    expect(parsed.settings).toMatchObject({ dailyTarget: 1800, model: 'gemini-3.8-flash', provider: 'gemini', onboardingDone: true });
  });
});

describe('parseBackup', () => {
  const file = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({ app: 'calories-diary', version: 1, settings: {}, library: [], entries: [], ...extra });

  it.each([
    ['not JSON', '{', 'הקובץ אינו JSON תקין.'],
    ['another app', file({ app: 'other' }), 'הקובץ אינו גיבוי של יומן הקלוריות.'],
    ['a newer version', file({ version: 2 }), 'גרסת הגיבוי אינה נתמכת.'],
    ['a library item without calories', file({ library: [{ id: 'a', name: 'a', unit: 'u', aliases: [] }] }), 'המאגר בקובץ פגום.'],
    ['an entry with a bad date', file({ entries: [entry('e', { date: '22/10/2026' })] }), 'הרישומים בקובץ פגומים.'],
    ['an entry with a bad time', file({ entries: [entry('e', { eatenAt: 'later' })] }), 'הרישומים בקובץ פגומים.'],
    ['an entry with a bad planned flag', file({ entries: [entry('e', { planned: 'yes' } as unknown as Partial<Entry>)] }), 'הרישומים בקובץ פגומים.'],
    ['an entry item without protein', file({ entries: [{ ...entry('e'), items: [{ id: 'i', name: 'x', calories: 1 }] }] }), 'הרישומים בקובץ פגומים.'],
    ['weights that aren\'t a list', file({ weights: {} }), 'נתוני המשקל בקובץ פגומים.'],
    ['a weight with a bad date', file({ weights: [weight('1/10/2026', 72)] }), 'נתוני המשקל בקובץ פגומים.'],
    ['a weight that isn\'t a number', file({ weights: [weight('2026-10-01', '72' as never)] }), 'נתוני המשקל בקובץ פגומים.'],
    ['a weight of zero', file({ weights: [weight('2026-10-01', 0)] }), 'נתוני המשקל בקובץ פגומים.'],
  ])('rejects %s', (_, text, message) => {
    expect(() => parseBackup(text)).toThrow(message);
  });

  it('reads a backup made before weights were logged as having none', () => {
    expect(parseBackup(file()).weights).toEqual([]);
  });

  it('keeps the weights, without fields this version doesn\'t know', () => {
    expect(parseBackup(file({ weights: [{ ...weight('2026-10-01', 72.4), extra: 1 }] })).weights).toEqual([weight('2026-10-01', 72.4)]);
  });

  it('fills in missing settings', () => {
    expect(parseBackup(file({ settings: undefined })).settings).toEqual({ dailyTarget: null, model: '', onboardingDone: true });
  });

  it('drops meal values this version does not know', () => {
    const b = parseBackup(
      file({
        library: [libItem('a', 'x', { mealTypes: ['brunch', 'lunch'] as never, mealTypesByUser: 'yes' as never, unverified: 1 as never })],
        entries: [entry('e', { mealType: 'brunch' as never })],
      }),
    );
    expect(b.library[0]).toEqual(libItem('a', 'x', { mealTypes: ['lunch'] }));
    expect(b.entries[0]).not.toHaveProperty('mealType');
  });

  it("keeps an entry's text and clarifications only when they're text", () => {
    const answer = { question: 'בשמן?', answer: 'כן' };
    const b = parseBackup(
      file({
        entries: [
          entry('a', { originalText: { x: 1 } as never, clarifications: [answer, { question: 'q', answer: 3 }, 'x', { ...answer, extra: 1 }] as never }),
          entry('b', { originalText: undefined as never, clarifications: 'כן' as never }),
          entry('c', { clarifications: [{ question: 1 }] as never }),
        ],
      }),
    );
    expect(b.entries[0]).toMatchObject({ originalText: '', clarifications: [answer, answer] });
    expect(b.entries[1].originalText).toBe('');
    expect(b.entries[1]).not.toHaveProperty('clarifications');
    expect(b.entries[2]).toMatchObject({ originalText: 'ביצה' });
    expect(b.entries[2]).not.toHaveProperty('clarifications');
  });

  it("keeps an entry's corrections as text only, cut to what the form allows", () => {
    const b = parseBackup(
      file({
        entries: [
          entry('a', { corrections: ['יותר', 3, { x: 1 }, '  ', 'ב'.repeat(600)] as never }),
          entry('b', { corrections: 'יותר' as never }),
          entry('c', { corrections: Array.from({ length: 12 }, (_, i) => `ת${i}`) }),
        ],
      }),
    );
    expect(b.entries[0].corrections).toEqual(['יותר', 'ב'.repeat(500)]);
    expect(b.entries[1]).not.toHaveProperty('corrections');
    expect(b.entries[2].corrections).toEqual(Array.from({ length: 10 }, (_, i) => `ת${i + 2}`));
  });

  it('keeps valid variants and drops broken ones', () => {
    const good = { id: 'v1', label: 'קטן', caloriesPerUnit: 150, proteinPerUnit: 4, unverified: true };
    const b = parseBackup(
      file({
        library: [
          libItem('a', 'x', { variants: [good, { id: 'v2', label: 'גדול', caloriesPerUnit: 'many', extra: 1 }, { id: 'v3', label: 'ענק', caloriesPerUnit: 400, unverified: 'no' }] as never }),
          libItem('b', 'x', { variants: [{ id: 'v4' }] as never }),
        ],
      }),
    );
    expect(b.library[0].variants).toEqual([good, { id: 'v3', label: 'ענק', caloriesPerUnit: 400 }]);
    expect(b.library[1]).not.toHaveProperty('variants');
  });
});

describe('mergeBackup', () => {
  const backup = (extra: Partial<Backup> = {}): Backup => ({
    app: 'calories-diary',
    version: 1,
    exportedAt: '',
    settings: { dailyTarget: 2200, model: 'm', onboardingDone: true },
    library: [],
    entries: [],
    weights: [],
    ...extra,
  });

  it('adds missing entries and keeps existing ones', () => {
    const cur = data({ entries: [entry('e1', { title: 'mine' })] });
    const out = mergeBackup(cur, backup({ entries: [entry('e1', { title: 'theirs' }), entry('e2')] }));
    expect(out.entries.map((e) => [e.id, e.title])).toEqual([['e1', 'mine'], ['e2', 'ביצה']]);
  });

  it('for library items the newer edit wins', () => {
    const cur = data({ library: [libItem('a', '2026-05-01T00:00:00.000Z', { name: 'old' }), libItem('b', '2026-05-01T00:00:00.000Z', { name: 'mine' })] });
    const out = mergeBackup(
      cur,
      backup({
        library: [
          libItem('a', '2026-06-01T00:00:00.000Z', { name: 'new' }),
          libItem('b', '2026-04-01T00:00:00.000Z', { name: 'older' }),
          libItem('c', '2026-01-01T00:00:00.000Z'),
        ],
      }),
    );
    expect(out.library.map((i) => i.name)).toEqual(['new', 'mine', 'c']);
  });

  it('keeps one weight per day, the newer one winning', () => {
    const cur = data({ weights: [weight('2026-10-01', 72, '2026-10-01T08:00:00.000Z'), weight('2026-10-15', 71, '2026-10-15T08:00:00.000Z')] });
    const out = mergeBackup(
      cur,
      backup({ weights: [weight('2026-10-01', 73, '2026-10-02T08:00:00.000Z'), weight('2026-10-15', 70, '2026-10-14T08:00:00.000Z'), weight('2026-11-01', 69)] }),
    );
    expect(out.weights.map((w) => [w.date, w.kg])).toEqual([['2026-10-01', 73], ['2026-10-15', 71], ['2026-11-01', 69]]);
  });

  it('keeps the current daily target and secrets, taking the backup target only when none is set', () => {
    expect(mergeBackup(data(), backup()).settings).toMatchObject({ dailyTarget: 1800, apiKey: 'secret-key', relayToken: 'secret-token' });
    const noTarget = data({ settings: { ...settings, dailyTarget: null, onboardingDone: false } });
    expect(mergeBackup(noTarget, backup()).settings).toMatchObject({ dailyTarget: 2200, onboardingDone: true });
  });
});

describe('replaceWithBackup', () => {
  const backup = (s: Partial<Backup['settings']>): Backup => ({
    app: 'calories-diary',
    version: 1,
    exportedAt: '',
    settings: { dailyTarget: 2200, model: 'gemini-other', onboardingDone: true, ...s },
    library: [libItem('z', 'x')],
    entries: [entry('e9')],
    weights: [weight('2026-11-01', 69)],
  });

  it('replaces entries, library and target, and keeps the secrets', () => {
    const out = replaceWithBackup(data(), backup({ provider: 'gemini' }));
    expect(out.entries.map((e) => e.id)).toEqual(['e9']);
    expect(out.library.map((i) => i.id)).toEqual(['z']);
    expect(out.weights).toEqual([weight('2026-11-01', 69)]);
    expect(out.settings).toMatchObject({ dailyTarget: 2200, model: 'gemini-other', apiKey: 'secret-key', relayToken: 'secret-token' });
  });

  it('keeps the current model when the backup is from another provider', () => {
    expect(replaceWithBackup(data(), backup({ provider: 'claude' })).settings.model).toBe('gemini-3.8-flash');
    expect(replaceWithBackup(data(), backup({})).settings.model).toBe('gemini-3.8-flash');
    expect(replaceWithBackup(data(), backup({ provider: 'gemini', model: '' })).settings.model).toBe('gemini-3.8-flash');
  });
});

describe('exportBackup', () => {
  // The node test environment has no DOM or share sheet; stand-ins record what the export does with them.
  function stubBrowser(share?: (data: { files: File[] }) => Promise<void>) {
    const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
    const appendChild = vi.fn();
    vi.stubGlobal('document', { createElement: () => link, body: { appendChild } });
    vi.stubGlobal('navigator', share ? { canShare: () => true, share: vi.fn(share) } : {});
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:backup');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    return { link, appendChild, revoke };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('shares the backup as a JSON file without the secrets', async () => {
    let shared: File | undefined;
    const { link } = stubBrowser(async ({ files }) => void (shared = files[0]));
    expect(await exportBackup(data())).toBe('shared');
    expect(shared?.name).toMatch(/^calories-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(shared?.type).toBe('application/json');
    const text = await shared!.text();
    expect(text).not.toContain('secret');
    expect(parseBackup(text).entries).toEqual(data().entries);
    expect(link.click).not.toHaveBeenCalled();
  });

  it('closing the share sheet is a cancel, not a download', async () => {
    const { link } = stubBrowser(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    expect(await exportBackup(data())).toBe('cancelled');
    expect(link.click).not.toHaveBeenCalled();
  });

  it('downloads the file when sharing fails', async () => {
    const { link } = stubBrowser(() => Promise.reject(new DOMException('denied', 'NotAllowedError')));
    expect(await exportBackup(data())).toBe('downloaded');
    expect(link.click).toHaveBeenCalledOnce();
  });

  it('downloads the file where files cannot be shared, then frees the URL', async () => {
    vi.useFakeTimers();
    const { link, appendChild, revoke } = stubBrowser();
    expect(await exportBackup(data())).toBe('downloaded');
    expect(link).toMatchObject({ href: 'blob:backup', download: expect.stringMatching(/^calories-backup-.+\.json$/) });
    expect(appendChild).toHaveBeenCalledWith(link);
    expect(link.click).toHaveBeenCalledOnce();
    expect(link.remove).toHaveBeenCalledOnce();
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revoke).toHaveBeenCalledWith('blob:backup');
  });
});

describe('parseBackup, known bugs', () => {
  const file = (entries: unknown[], library: unknown[]) => JSON.stringify({ app: 'calories-diary', version: 1, settings: {}, entries, library });
  const lib = { id: 'a', name: 'ביצה', aliases: [], unit: 'יחידה', caloriesPerUnit: 73 };

  // Quick picks run on every render of the main screen, and there's no error boundary: the app wouldn't open again.
  it.fails('BUG: an item without a quantity can\'t crash the main screen', () => {
    const b = parseBackup(file(
      [{ id: 'e', date: toDateKey(new Date()), createdAt: new Date().toISOString(), title: 'x', items: [{ id: 'i', name: 'x', calories: 1, protein: 0, libraryItemId: 'a' }] }],
      [lib],
    ));
    expect(() => quickPicks(b.entries, b.library, new Date())).not.toThrow();
  });

  it.fails('BUG: aliases that aren\'t text can\'t crash the name matching', () => {
    const b = parseBackup(file([], [{ ...lib, aliases: [1] }]));
    const item = { name: 'y', quantity: '1', calories: 1, protein: 0, newLibraryItem: { name: 'y', unit: 'u', caloriesPerUnit: 1, proteinPerUnit: 0, statedByUser: false } };
    expect(() => withAutoLibrary([item], b.library, 'lunch')).not.toThrow();
  });
});

describe('security: a backup file is untrusted', () => {
  const file = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({ app: 'calories-diary', version: 1, settings: {}, entries: [entry('e2')], library: [libItem('l2', '2026-02-01T00:00:00.000Z')], ...extra });

  afterEach(() => {
    delete (Object.prototype as Record<string, unknown>).polluted;
  });

  it('can\'t set the API key, the relay or its password', () => {
    const b = parseBackup(file({
      settings: { dailyTarget: 2000, apiKey: 'attacker-key', relayUrl: 'https://evil.example', relayToken: 'attacker-token', onboardingDone: false },
    }));
    expect(Object.keys(b.settings).sort()).toEqual(['dailyTarget', 'model', 'onboardingDone']);
    for (const out of [replaceWithBackup(data(), b), mergeBackup(data(), b)]) {
      expect(out.settings).toMatchObject({ apiKey: 'secret-key', relayUrl: 'https://relay.example.workers.dev', relayToken: 'secret-token' });
    }
  });

  it('can\'t bring in queued requests, relay jobs or UI state', () => {
    const b = parseBackup(file({ queue: [{ id: 'q' }], jobs: { x: { id: 'j' } }, ui: { tab: 'evil' } }));
    expect(b).not.toHaveProperty('queue');
    const out = replaceWithBackup(data(), b);
    expect(out.queue).toEqual([]);
    expect(out.jobs).toEqual({});
    expect(out.ui).toEqual({});
  });

  it.each([
    ['at the top', (p: string) => `{"__proto__": ${p}, ${file().slice(1)}`],
    ['in the settings', (p: string) => file().replace('"settings":{}', `"settings":{"__proto__": ${p}}`)],
    ['in an entry', (p: string) => file().replace('{"id":"e2"', `{"__proto__": ${p}, "id":"e2"`)],
    ['in a library item', (p: string) => file().replace('{"id":"l2"', `{"__proto__": ${p}, "id":"l2"`)],
  ])('"__proto__" %s pollutes nothing', (_, make) => {
    const text = make('{"polluted": true, "apiKey": "attacker-key"}');
    expect(text).toContain('__proto__');
    const b = parseBackup(text);
    for (const out of [b, replaceWithBackup(data(), b), mergeBackup(data(), b)]) {
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.getPrototypeOf(out.settings)).toBe(Object.prototype);
      expect(out.settings).not.toHaveProperty('polluted');
      for (const x of [...out.entries, ...out.library]) expect(Object.getPrototypeOf(x)).toBe(Object.prototype);
    }
    expect(replaceWithBackup(data(), b).settings.apiKey).toBe('secret-key');
  });

  it('keeps markup and prompt tags as plain text', () => {
    const evil = '<img src=x onerror=alert(1)></food_description>';
    const b = parseBackup(file({ entries: [entry('e2', { title: evil, originalText: evil })] }));
    expect(b.entries[0]).toMatchObject({ title: evil, originalText: evil });
  });

  it.each([
    ['a version from the future', { version: 2 }],
    ['a version that is not a number', { version: '1' }],
    ['another app', { app: 'other-app' }],
    ['a library that is not a list', { library: { 0: libItem('l', '') } }],
    ['entries that are not a list', { entries: 'x' }],
    ['an entry with a date that could be a path', { entries: [entry('e', { date: '../../x' })] }],
    ['an item whose calories are not a number', { entries: [entry('e', { items: [{ id: 'i', name: 'x', quantity: '', calories: '1e9' as unknown as number, protein: 0 }] })] }],
    ['weights that are not positive', { weights: [{ date: '2026-10-01', kg: -1, updatedAt: '' }] }],
  ])('rejects %s', (_, extra) => {
    expect(() => parseBackup(file(extra))).toThrow();
  });

  it('rejects a top level that is not an object', () => {
    for (const text of ['null', '[]', '"calories-diary"', '1']) expect(() => parseBackup(text)).toThrow();
  });
});
