// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { TODAY, TOMORROW, entry, entryItem, flush, freezeDate, libItem, renderStored, settings } from './helpers/ui';
import { gemini, json, stubNetwork } from './helpers/network';
import { PortionComposer } from '../src/components/PortionComposer';
import type { AppData } from '../src/services/db';
import type { Entry, MealType } from '../src/types';

vi.mock('idb-keyval', () => import('./helpers/idb'));

const pasta = libItem('pasta', { name: 'פסטה', unit: '100 גרם מבושלת', caloriesPerUnit: 150, proteinPerUnit: 5 });
const sauce = libItem('sauce', { name: 'בולונז', aliases: ['רוטב בשר'], unit: 'מצקת', caloriesPerUnit: 120, proteinPerUnit: 9 });
const cheese = libItem('cheese', { name: 'פרמזן', unit: 'כף', caloriesPerUnit: 20 });
const water = libItem('water', { name: 'פסטה מים', unit: 'כוס', caloriesPerUnit: 0 });
const library = [pasta, sauce, cheese, water];

type Opts = { dayEntries?: Entry[]; target?: number | null; marked?: MealType | null; date?: string };
async function setup(opts: Opts = {}, data: Partial<AppData> = {}) {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  const view = await renderStored(
    <PortionComposer
      date={opts.date ?? TODAY}
      dayEntries={opts.dayEntries ?? []}
      target={opts.target === undefined ? 2000 : opts.target}
      marked={opts.marked ?? null}
      onSubmit={onSubmit}
      onCancel={onCancel}
    />,
    { library, ...data },
  );
  return { ...view, onSubmit, onCancel };
}

const dialog = () => screen.getByRole('dialog');
const btn = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const budget = () => within(dialog()).getByRole('textbox', { name: /תקציב/ }) as HTMLInputElement;
const search = () => screen.getByRole('textbox', { name: 'חיפוש במאגר' }) as HTMLInputElement;
const add = (query: string, name: string) => {
  fireEvent.change(search(), { target: { value: query } });
  fireEvent.click(btn(new RegExp(`^${name}`)));
};
const quantities = () => screen.getAllByTestId('portion-quantity').map((e) => e.textContent);
const slider = (name: string) => screen.getByRole('slider', { name: `כמה ${name}` }) as HTMLInputElement;
const setBudget = (v: string) => fireEvent.change(budget(), { target: { value: v } });
/** An eaten entry with pasta and sauce, at these calories. */
const together = (id: string, pastaCal: number, sauceCal: number) =>
  entry(id, { date: '2026-11-01', items: [entryItem(`${id}-p`, { libraryItemId: 'pasta', calories: pastaCal }), entryItem(`${id}-s`, { libraryItemId: 'sauce', calories: sauceCal })] });

beforeEach(() => freezeDate());

describe('PortionComposer', () => {
  it("starts from the meal's budget, by the time", async () => {
    await setup();
    // Noon is still breakfast: 30 of 100, keeping room for lunch and dinner.
    expect(btn('בוקר').getAttribute('aria-pressed')).toBe('true');
    expect(budget().value).toBe('600');
  });

  it('takes the meal marked on the screen, and another meal\'s budget when picked', async () => {
    await setup({ marked: 'dinner', dayEntries: [entry('e', { items: [entryItem('a', { calories: 1500 })] })] });
    expect(btn('ערב').getAttribute('aria-pressed')).toBe('true');
    expect(budget().value).toBe('500');
    fireEvent.click(btn('נשנוש'));
    expect(budget().value).toBe('80');
  });

  it('can take everything that is left today', async () => {
    await setup({ dayEntries: [entry('e', { items: [entryItem('a', { calories: 1500 })] })] });
    // Breakfast keeps room for lunch and dinner: 30 of 100.
    expect(budget().value).toBe('150');
    fireEvent.click(btn(/כל מה שנשאר/));
    expect(budget().value).toBe('500');
  });

  it('without a daily target, asks for the calories', async () => {
    await setup({ target: null });
    expect(budget().value).toBe('');
    expect(dialog().textContent).toContain('אין יעד יומי');
  });

  it('says when the target is used up', async () => {
    await setup({ dayEntries: [entry('e', { items: [entryItem('a', { calories: 2500 })] })] });
    expect(dialog().textContent).toContain('חרגת מהיעד היום');
  });

  it('finds library foods by name or alias, without the picked ones or ones without calories', async () => {
    await setup();
    fireEvent.change(search(), { target: { value: 'פסטה' } });
    expect(screen.getAllByRole('button', { name: /· / }).map((b) => b.textContent)).toEqual(['פסטה · 100 גרם מבושלת']);
    fireEvent.click(btn(/^פסטה/));
    expect(search().value).toBe('');
    fireEvent.change(search(), { target: { value: 'פסטה' } });
    expect(dialog().textContent).toContain('לא נמצא במאגר');
    fireEvent.change(search(), { target: { value: 'רוטב' } });
    expect(btn(/^בולונז/)).toBeTruthy();
  });

  it('one food takes the whole budget, in its own unit', async () => {
    await setup();
    add('פסטה', 'פסטה');
    expect(quantities()).toEqual(['400 גרם מבושלת']);
    expect(screen.queryByRole('slider')).toBeNull();
    setBudget('500');
    expect(quantities()).toEqual(['330 גרם מבושלת']);
    expect(dialog().textContent).toContain('סה״כ 495 קלוריות');
  });

  it('takes the ratio from entries where the foods were eaten together', async () => {
    const calls = stubNetwork(() => json({}, 500));
    await setup({}, { entries: [together('a', 300, 100), together('b', 300, 100)] });
    setBudget('500');
    add('פסטה', 'פסטה');
    add('בולונז', 'בולונז');
    // 375 for pasta, 125 for sauce.
    expect(quantities()).toEqual(['250 גרם מבושלת', '1 מצקת']);
    expect(dialog().textContent).toContain('לפי מה שרשמת בעבר');
    expect(calls).toHaveLength(0);
  });

  it('asks the AI once for a usual serving, and saves it for next time', async () => {
    const calls = stubNetwork(() => gemini({ items: [{ id: 'pasta', amount: 2 }, { id: 'sauce', amount: 1.25 }] }));
    const { store, unmount } = await setup();
    setBudget('450');
    add('פסטה', 'פסטה');
    add('בולונז', 'בולונז');
    expect(dialog().textContent).toContain('מחפש יחס מקובל');
    expect(btn('רישום').disabled).toBe(true);
    await flush();
    // 300 : 150 → 300 for pasta, 150 for sauce.
    expect(quantities()).toEqual(['200 גרם מבושלת', 'מצקת ורבע']);
    expect(dialog().textContent).toContain('יחס מקובל, לפי ה-AI');
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toContain('\\"id\\":\\"sauce\\"');
    expect(store().ui.typicalPortions).toEqual({
      'pasta,sauce': [{ itemId: 'pasta', unit: '100 גרם מבושלת', amount: 2 }, { itemId: 'sauce', unit: 'מצקת', amount: 1.25 }],
    });

    unmount();
    await setup({}, { ui: store().ui });
    setBudget('450');
    add('בולונז', 'בולונז');
    add('פסטה', 'פסטה');
    expect(quantities()).toEqual(['מצקת ורבע', '200 גרם מבושלת']);
    expect(calls).toHaveLength(1);
  });

  it('splits evenly when the AI fails, and says why', async () => {
    stubNetwork(() => json({ error: { code: 400, message: 'bad' } }, 400));
    await setup();
    setBudget('300');
    add('פסטה', 'פסטה');
    add('בולונז', 'בולונז');
    await flush();
    expect(quantities()).toEqual(['100 גרם מבושלת', 'מצקת ורבע']);
    expect(dialog().textContent).toContain('לא הצלחתי לקבל יחס מקובל: הבקשה נדחתה.');
    expect(dialog().textContent).toContain('חלוקה שווה');
  });

  it('splits evenly without an API key, without asking', async () => {
    const calls = stubNetwork(() => json({}, 500));
    await setup({}, { settings: settings({ apiKey: '' }) });
    add('פסטה', 'פסטה');
    add('בולונז', 'בולונז');
    expect(dialog().textContent).toContain('חלוקה שווה');
    expect(calls).toHaveLength(0);
  });

  it('drops an answer for foods no longer picked', async () => {
    let answer: (r: Response) => void = () => {};
    stubNetwork(() => new Promise<Response>((resolve) => (answer = resolve)));
    const { store } = await setup({}, { settings: settings() });
    setBudget('300');
    add('פסטה', 'פסטה');
    add('בולונז', 'בולונז');
    fireEvent.click(btn('הסרת בולונז'));
    answer(gemini({ items: [{ id: 'pasta', amount: 2 }, { id: 'sauce', amount: 1 }] }));
    await flush();
    expect(quantities()).toEqual(['200 גרם מבושלת']);
    expect(store().ui.typicalPortions?.['pasta,sauce']).toBeTruthy();
  });

  it('the sliders change the ratio, keeping the budget', async () => {
    await setup({}, { entries: [together('a', 250, 250)] });
    setBudget('600');
    add('פסטה', 'פסטה');
    add('בולונז', 'בולונז');
    expect(slider('פסטה').value).toBe('50');
    fireEvent.change(slider('פסטה'), { target: { value: '75' } });
    expect(slider('בולונז').value).toBe('25');
    expect(quantities()).toEqual(['300 גרם מבושלת', 'מצקת ורבע']);
  });

  it('a third food gets its share, and takes it back when removed', async () => {
    await setup({}, { settings: settings({ apiKey: '' }) });
    setBudget('600');
    add('פסטה', 'פסטה');
    add('בולונז', 'בולונז');
    add('פרמזן', 'פרמזן');
    expect(quantities()).toEqual(['130 גרם מבושלת', 'מצקת וחצי', '10 כפות']);
    fireEvent.click(btn('הסרת פרמזן'));
    expect(quantities()).toEqual(['200 גרם מבושלת', '2 מצקות וחצי']);
  });

  it('picks a variant, and works with its values', async () => {
    const borekas = libItem('borekas', {
      name: 'בורקס',
      unit: 'יחידה',
      caloriesPerUnit: 300,
      variants: [{ id: 'big', label: 'גדול', caloriesPerUnit: 300 }, { id: 'small', label: 'קטן', caloriesPerUnit: 150 }],
    });
    const { onSubmit } = await setup({}, { library: [borekas] });
    setBudget('300');
    add('בורקס', 'בורקס');
    expect(quantities()).toEqual(['1 יחידה']);
    fireEvent.click(btn('קטן'));
    expect(quantities()).toEqual(['2 יחידות']);
    fireEvent.click(btn('רישום'));
    expect(onSubmit.mock.calls[0][0].items).toMatchObject([{ name: 'בורקס קטן', quantity: '2 יחידות', calories: 300, variantId: 'small' }]);
  });

  it('logs the portion as an entry for the meal picked', async () => {
    const { onSubmit } = await setup({}, { entries: [together('a', 300, 100)] });
    fireEvent.click(btn('ערב'));
    setBudget('500');
    add('פסטה', 'פסטה');
    add('בולונז', 'בולונז');
    fireEvent.click(btn('רישום'));
    const e: Entry = onSubmit.mock.calls[0][0];
    expect(e).toMatchObject({
      date: TODAY,
      title: 'פסטה ובולונז',
      mealType: 'dinner',
      computedLocally: true,
      items: [
        { name: 'פסטה', quantity: '250 גרם מבושלת', calories: 375, protein: 12.5, libraryItemId: 'pasta' },
        { name: 'בולונז', quantity: '1 מצקת', calories: 120, protein: 9, libraryItemId: 'sauce' },
      ],
    });
    expect(e.planned).toBeUndefined();
  });

  it("plans tomorrow's portion", async () => {
    const { onSubmit } = await setup({ date: TOMORROW });
    add('פסטה', 'פסטה');
    fireEvent.click(btn('רישום'));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ date: TOMORROW, planned: true });
  });

  it("can't log nothing", async () => {
    const { onCancel } = await setup();
    expect(btn('רישום').disabled).toBe(true);
    add('פסטה', 'פסטה');
    setBudget('0');
    expect(btn('רישום').disabled).toBe(true);
    setBudget('abc');
    expect(btn('רישום').disabled).toBe(true);
    fireEvent.click(btn('ביטול'));
    expect(onCancel).toHaveBeenCalled();
  });

  it('stops offering more foods after 4', async () => {
    const extra = libItem('rice', { name: 'אורז', caloriesPerUnit: 200 });
    await setup({}, { library: [...library, extra], settings: settings({ apiKey: '' }) });
    add('פסטה', 'פסטה');
    add('בולונז', 'בולונז');
    add('פרמזן', 'פרמזן');
    add('אורז', 'אורז');
    expect(screen.queryByRole('textbox', { name: 'חיפוש במאגר' })).toBeNull();
  });

  describe('security', () => {
    it('shows a food name with markup as text', async () => {
      const evil = libItem('evil', { name: '<img src=x onerror=alert(1)>', caloriesPerUnit: 100 });
      const { container } = await setup({}, { library: [evil] });
      add('img', '<img');
      expect(container.querySelector('img')).toBeNull();
      expect(dialog().textContent).toContain('<img src=x onerror=alert(1)>');
    });
  });
});
