// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { NOW, TODAY, TOMORROW, YESTERDAY, freezeDate, libItem } from './helpers/ui';
import { ManualEntryForm } from '../src/components/ManualEntryForm';
import type { Entry, LibraryItem } from '../src/types';

const pasta = libItem('pasta', { name: 'פסטה', unit: '100 גרם מבושלת', caloriesPerUnit: 150, proteinPerUnit: 5 });
const sauce = libItem('sauce', { name: 'בולונז', unit: 'מצקת', caloriesPerUnit: 120, proteinPerUnit: 9 });
const borekas = libItem('borekas', {
  name: 'בורקס',
  caloriesPerUnit: 300,
  variants: [{ id: 'big', label: 'גדול', caloriesPerUnit: 300 }, { id: 'small', label: 'קטן', caloriesPerUnit: 150, proteinPerUnit: 4 }],
});

const setup = (date = TODAY, library: LibraryItem[] = [pasta, sauce, borekas]) => {
  const onSubmit = vi.fn<(e: Entry) => void>();
  const onCancel = vi.fn();
  render(<ManualEntryForm date={date} library={library} onSubmit={onSubmit} onCancel={onCancel} />);
  return { onSubmit, onCancel };
};
const pick = (query: string, name: string) => {
  fireEvent.change(screen.getByRole('textbox', { name: 'חיפוש במאגר' }), { target: { value: query } });
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
};
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => screen.getByRole('button', { name: 'הוספה' }) as HTMLButtonElement;

beforeEach(() => freezeDate());

describe('ManualEntryForm', () => {
  it('needs a name and calories', () => {
    setup();
    expect(submit().disabled).toBe(true);
    type('שם', '  ');
    type('קלוריות', '100');
    expect(submit().disabled).toBe(true);
    type('שם', 'חטיף');
    expect(submit().disabled).toBe(false);
  });

  it.each(['-5', 'abc'])('refuses calories of %s', (cal) => {
    const { onSubmit } = setup();
    type('שם', 'חטיף');
    type('קלוריות', cal);
    expect(submit().disabled).toBe(true);
    fireEvent.submit(submit().closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('refuses a protein value that isn\'t a number', () => {
    setup();
    type('שם', 'חטיף');
    type('קלוריות', '100');
    type(/חלבון/, 'x');
    expect(submit().disabled).toBe(true);
  });

  it('builds a one-item entry, rounding the values', () => {
    const { onSubmit } = setup();
    type('שם', '  חטיף חלבון ');
    type('קלוריות', '199.6');
    type(/חלבון/, '20,44');
    fireEvent.click(submit());
    const e = onSubmit.mock.calls[0][0];
    expect(e).toMatchObject({ date: TODAY, title: 'חטיף חלבון', originalText: '', createdAt: NOW.toISOString(), mealType: 'breakfast' });
    expect(e.items).toEqual([expect.objectContaining({ name: 'חטיף חלבון', quantity: '', calories: 200, protein: 20.4 })]);
    expect(e.planned).toBeUndefined();
    expect(e.eatenAt).toBeUndefined();
  });

  it('counts missing protein as 0', () => {
    const { onSubmit } = setup();
    type('שם', 'תפוח');
    type('קלוריות', '50');
    fireEvent.click(submit());
    expect(onSubmit.mock.calls[0][0].items[0].protein).toBe(0);
  });

  it('takes the time given, and the meal from it', () => {
    const { onSubmit } = setup(YESTERDAY);
    type('שם', 'פסטה');
    type('קלוריות', '500');
    fireEvent.change(screen.getByLabelText('שעה'), { target: { value: '13:15' } });
    fireEvent.click(submit());
    const e = onSubmit.mock.calls[0][0];
    expect(e.eatenAt).toBe(new Date(2026, 10, 3, 13, 15).toISOString());
    expect(e.mealType).toBe('lunch');
  });

  it('plans an entry for tomorrow', () => {
    const { onSubmit } = setup(TOMORROW);
    type('שם', 'כריך');
    type('קלוריות', '300');
    fireEvent.click(submit());
    expect(onSubmit.mock.calls[0][0].planned).toBe(true);
  });

  it('labels the default time by the day', () => {
    setup(TODAY);
    expect(screen.getByRole('dialog').textContent).toContain('עכשיו');
  });

  describe('from the library', () => {
    it('works the values out from the amount typed in each food\'s unit', () => {
      const { onSubmit } = setup();
      pick('פסטה', 'פסטה');
      expect(screen.queryByLabelText('שם')).toBeNull();
      expect(screen.getByRole('dialog').textContent).toContain('גרם מבושלת');
      expect(submit().disabled).toBe(true);
      type('כמה פסטה', '180');
      pick('בולונז', 'בולונז');
      expect(submit().disabled).toBe(true);
      type('כמה בולונז', '1.5');
      expect(screen.getByRole('dialog').textContent).toContain('סה״כ 450 קלוריות · 22.5 ג׳ חלבון');
      fireEvent.click(submit());
      const e = onSubmit.mock.calls[0][0];
      expect(e).toMatchObject({
        date: TODAY,
        title: 'פסטה ובולונז',
        originalText: 'פסטה, 180 גרם מבושלת; בולונז, מצקת וחצי',
        createdAt: NOW.toISOString(),
        mealType: 'breakfast',
        computedLocally: true,
        items: [
          { name: 'פסטה', quantity: '180 גרם מבושלת', calories: 270, protein: 9, libraryItemId: 'pasta' },
          { name: 'בולונז', quantity: 'מצקת וחצי', calories: 180, protein: 13.5, libraryItemId: 'sauce' },
        ],
      });
      expect(e.planned).toBeUndefined();
    });

    it.each(['0', '-1', 'abc', ''])('refuses an amount of "%s"', (amount) => {
      const { onSubmit } = setup();
      pick('פסטה', 'פסטה');
      type('כמה פסטה', amount);
      expect(submit().disabled).toBe(true);
      fireEvent.submit(submit().closest('form')!);
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('takes a variant\'s values', () => {
      const { onSubmit } = setup();
      pick('בורקס', 'בורקס');
      fireEvent.click(screen.getByRole('button', { name: 'קטן' }));
      type('כמה בורקס קטן', '2');
      fireEvent.click(submit());
      expect(onSubmit.mock.calls[0][0].items).toMatchObject([{ name: 'בורקס קטן', quantity: '2 יחידות', calories: 300, protein: 8, variantId: 'small' }]);
    });

    it('goes back to typing by hand when the last food is removed', () => {
      setup();
      pick('פסטה', 'פסטה');
      fireEvent.click(screen.getByRole('button', { name: 'הסרת פסטה' }));
      expect(screen.getByLabelText('שם')).toBeTruthy();
    });

    it('keeps each amount with its food when one is removed', () => {
      const { onSubmit } = setup();
      pick('פסטה', 'פסטה');
      type('כמה פסטה', '100');
      pick('בולונז', 'בולונז');
      type('כמה בולונז', '2');
      fireEvent.click(screen.getByRole('button', { name: 'הסרת פסטה' }));
      fireEvent.click(submit());
      expect(onSubmit.mock.calls[0][0].items).toMatchObject([{ name: 'בולונז', quantity: '2 מצקות', calories: 240 }]);
    });

    it('takes the time given, and plans tomorrow', () => {
      const { onSubmit } = setup(TOMORROW);
      pick('פסטה', 'פסטה');
      type('כמה פסטה', '200');
      fireEvent.change(screen.getByLabelText('שעה'), { target: { value: '19:30' } });
      fireEvent.click(submit());
      expect(onSubmit.mock.calls[0][0]).toMatchObject({ planned: true, mealType: 'dinner', eatenAt: new Date(2026, 10, 5, 19, 30).toISOString() });
    });
  });

  it('cancels', () => {
    const { onCancel, onSubmit } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'ביטול' }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
