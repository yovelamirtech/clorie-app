// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { NOW, TODAY, TOMORROW, YESTERDAY, entry, entryItem, flush, freezeDate, libItem, renderStored } from './helpers/ui';
import { EntryCard } from '../src/components/EntryCard';
import type { Entry, LibraryItem } from '../src/types';

vi.mock('idb-keyval', () => import('./helpers/idb'));

// Keeps the card on the store's current version of the entry, like the Today screen does.
import { useStore } from '../src/store/store';
function Card({ id, expanded = true, onToggle = () => {}, onCorrect }: {
  id: string;
  expanded?: boolean;
  onToggle?: () => void;
  onCorrect?: (note: string) => void;
}) {
  const found = useStore().entries.find((e) => e.id === id);
  return found ? <EntryCard entry={found} expanded={expanded} highlight={false} onToggle={onToggle} onCorrect={onCorrect} /> : <div>נמחק</div>;
}

const setup = async (e: Entry, library: LibraryItem[] = [], props: Partial<Parameters<typeof Card>[0]> = {}) => {
  const view = await renderStored(<Card id={e.id} {...props} />, { entries: [e], library });
  return { ...view, current: () => view.store().entries.find((x) => x.id === e.id) };
};
const btn = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const editCalories = async (calories: string, protein?: string) => {
  fireEvent.click(btn('עריכה'));
  fireEvent.change(screen.getByLabelText('קלוריות'), { target: { value: calories } });
  if (protein !== undefined) fireEvent.change(screen.getByLabelText('חלבון'), { target: { value: protein } });
  fireEvent.click(btn('שמירה'));
  await flush();
};

beforeEach(() => freezeDate());

describe('EntryCard', () => {
  describe('collapsed', () => {
    it('shows the title, total and time, and opens on tap', async () => {
      const onToggle = vi.fn();
      await setup(entry('e', { title: 'ארוחת בוקר: חביתה', items: [entryItem('a', { calories: 100 }), entryItem('b', { calories: 250 })] }), [], { expanded: false, onToggle });
      const header = screen.getByRole('button', { expanded: false });
      expect(header.textContent).toContain('חביתה');
      expect(header.textContent).not.toContain('ארוחת בוקר');
      expect(header.textContent).toContain('350');
      expect(header.textContent).toContain('08:30');
      expect(screen.queryByRole('button', { name: 'עריכה' })).toBeNull();
      fireEvent.click(header);
      expect(onToggle).toHaveBeenCalledOnce();
    });

    it('doesn\'t show a time from another day', async () => {
      await setup(entry('e', { date: YESTERDAY }), [], { expanded: false });
      expect(screen.getByRole('button', { expanded: false }).textContent).not.toContain('08:30');
    });
  });

  describe('expanded', () => {
    it('shows the original text, answers and item details', async () => {
      await setup(entry('e', {
        originalText: 'שתי ביצים',
        clarifications: [{ question: 'בשמן?', answer: 'כן' }],
        items: [entryItem('a', { name: 'ביצה', quantity: '2 יחידות', assumption: 'הנחתי גודל בינוני', calories: 146, protein: 12.6 })],
      }));
      for (const text of ['שתי ביצים', 'בשמן?', 'כן', 'ביצה', '2 יחידות', 'הנחתי גודל בינוני', '146']) {
        expect(screen.getAllByText(new RegExp(text)).length).toBeGreaterThan(0);
      }
    });

    it('warns about a very high value', async () => {
      await setup(entry('e', { items: [entryItem('a', { calories: 3001 })] }));
      expect(screen.getByText(/ערך גבוה במיוחד/)).toBeTruthy();
    });

    it('doesn\'t warn at the limit', async () => {
      await setup(entry('e', { items: [entryItem('a', { calories: 3000 })] }));
      expect(screen.queryByText(/ערך גבוה במיוחד/)).toBeNull();
    });

    it('notes an entry worked out without the AI', async () => {
      await setup(entry('e', { computedLocally: true }));
      expect(screen.getByText(/בלי AI/)).toBeTruthy();
    });

    it('lists foods this entry added to the library, while they\'re still there', async () => {
      const items = [entryItem('a', { libraryItemId: 'kept', addedToLibrary: true }), entryItem('b', { libraryItemId: 'deleted', addedToLibrary: true })];
      await setup(entry('e', { items }), [libItem('kept', { name: 'נקניקיה' })]);
      expect(screen.getByText(/נוסף למאגר/).textContent).toContain('נקניקיה');
      expect(screen.getByText(/נוסף למאגר/).textContent).not.toContain('deleted');
    });

    it('marks items from the library and edited items', async () => {
      await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'egg', editedByUser: true })] }), [libItem('egg')]);
      expect(screen.getByText('מאגר')).toBeTruthy();
      expect(screen.getByText('נערך')).toBeTruthy();
    });

    it.fails('BUG: doesn\'t mark an item "from the library" after the library item was deleted', async () => {
      await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'gone' })] }));
      expect(screen.queryByText('מאגר')).toBeNull();
    });
  });

  describe('editing an item', () => {
    it('starts from the current values and can be cancelled', async () => {
      const { current } = await setup(entry('e', { items: [entryItem('a', { calories: 200, protein: 10 })] }));
      fireEvent.click(btn('עריכה'));
      expect((screen.getByLabelText('קלוריות') as HTMLInputElement).value).toBe('200');
      expect((screen.getByLabelText('חלבון') as HTMLInputElement).value).toBe('10');
      fireEvent.change(screen.getByLabelText('קלוריות'), { target: { value: '999' } });
      fireEvent.click(btn('ביטול'));
      expect(current()!.items[0].calories).toBe(200);
    });

    it.each([['-1', '10'], ['abc', '10'], ['', '10'], ['200', '-1'], ['200', '']])('refuses calories %j with protein %j', async (cal, prot) => {
      await setup(entry('e'));
      fireEvent.click(btn('עריכה'));
      fireEvent.change(screen.getByLabelText('קלוריות'), { target: { value: cal } });
      fireEvent.change(screen.getByLabelText('חלבון'), { target: { value: prot } });
      expect(btn('שמירה').disabled).toBe(true);
    });

    it('saves rounded values and marks the item as edited', async () => {
      const { current } = await setup(entry('e', { items: [entryItem('a', { calories: 200 }), entryItem('b')] }));
      fireEvent.click(screen.getAllByRole('button', { name: 'עריכה' })[0]);
      fireEvent.change(screen.getByLabelText('קלוריות'), { target: { value: '250.6' } });
      fireEvent.change(screen.getByLabelText('חלבון'), { target: { value: '11,26' } });
      fireEvent.click(btn('שמירה'));
      await flush();
      expect(current()!.items[0]).toMatchObject({ calories: 251, protein: 11.3, editedByUser: true });
      expect(current()!.items[1].editedByUser).toBeUndefined();
    });

    it('doesn\'t offer the library when only the protein changed', async () => {
      await setup(entry('e', { items: [entryItem('a', { calories: 200, protein: 10 })] }));
      await editCalories('200', '12');
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('offers to save a corrected food, per unit', async () => {
      const { store, current } = await setup(entry('e', { mealType: 'lunch', items: [entryItem('a', { name: 'נקניקיה', quantity: '2 יחידות', calories: 200, protein: 10 })] }));
      await editCalories('300');
      const dialog = screen.getByRole('dialog', { name: 'לשמור במאגר?' });
      expect(dialog.textContent).toContain('2 יחידות = 300 קלוריות');
      expect((within(dialog).getByLabelText('קלוריות ליחידה') as HTMLInputElement).value).toBe('150');
      expect((within(dialog).getByLabelText('יחידה') as HTMLInputElement).value).toBe('יחידה');
      fireEvent.click(within(dialog).getByRole('button', { name: 'שמירה' }));
      await flush();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(store().library).toEqual([expect.objectContaining({ name: 'נקניקיה', caloriesPerUnit: 150, mealTypes: ['lunch'] })]);
      expect(current()!.items[0].libraryItemId).toBe(store().library[0].id);
      expect(current()!.items[0].calories).toBe(300);
    });

    it('can skip saving to the library', async () => {
      const { store } = await setup(entry('e'));
      await editCalories('300');
      fireEvent.click(btn('דילוג'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(store().library).toEqual([]);
    });

    it('offers to update a matched library item', async () => {
      const { store } = await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'egg', quantity: '2 יחידות', calories: 200 })] }), [libItem('egg', { caloriesPerUnit: 100 })]);
      await editCalories('300');
      const dialog = screen.getByRole('dialog', { name: 'לעדכן במאגר?' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'עדכון' }));
      await flush();
      expect(store().library).toEqual([expect.objectContaining({ id: 'egg', caloriesPerUnit: 150 })]);
    });

    it('offers a new item when the matched one was deleted', async () => {
      await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'gone' })] }));
      await editCalories('300');
      expect(screen.getByRole('dialog', { name: 'לשמור במאגר?' })).toBeTruthy();
    });

    describe('keeps the library item\'s unit', () => {
      const schnitzel = libItem('sch', { name: 'שניצל ביתי מטוגן', unit: '100 גרם', caloriesPerUnit: 250, proteinPerUnit: 18 });
      const sixSmall = () => entry('e', { mealType: 'dinner', items: [entryItem('a', { name: 'שניצלים קטנים', libraryItemId: 'sch', quantity: '6 שניצלים קטנים', calories: 600, protein: 40 })] });

      it('updates the value per 100 g by the ratio, for an amount in grams', async () => {
        const { store } = await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'sch', quantity: '200 גרם', calories: 500, protein: 36 })] }), [schnitzel]);
        await editCalories('560', '40');
        const dialog = screen.getByRole('dialog', { name: 'לעדכן במאגר?' });
        expect((within(dialog).getByLabelText('יחידה') as HTMLInputElement).value).toBe('100 גרם');
        expect((within(dialog).getByLabelText('קלוריות ליחידה') as HTMLInputElement).value).toBe('280');
        fireEvent.click(within(dialog).getByRole('button', { name: 'עדכון' }));
        await flush();
        expect(store().library).toEqual([expect.objectContaining({ id: 'sch', unit: '100 גרם', caloriesPerUnit: 280, proteinPerUnit: 20 })]);
      });

      it('converts grams to a unit that states its weight', async () => {
        const cup = libItem('cot', { unit: 'גביע (250 גרם)', caloriesPerUnit: 200 });
        const { store } = await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'cot', quantity: '125 גרם', calories: 100 })] }), [cup]);
        await editCalories('120', '10');
        fireEvent.click(btn('עדכון'));
        await flush();
        expect(store().library[0]).toMatchObject({ unit: 'גביע (250 גרם)', caloriesPerUnit: 240 });
      });

      it('doesn\'t update an item per 100 g from a count of units, and asks how instead', async () => {
        const { store } = await setup(sixSmall(), [schnitzel]);
        await editCalories('510');
        expect(screen.queryByRole('dialog', { name: 'לעדכן במאגר?' })).toBeNull();
        const dialog = screen.getByRole('dialog', { name: 'היחידות לא תואמות' });
        expect(dialog.textContent).toContain('"שניצל ביתי מטוגן" רשום במאגר לפי 100 גרם');
        expect(dialog.textContent).toContain('"6 שניצלים קטנים"');
        expect(store().library).toEqual([schnitzel]);
      });

      it('"לא לעדכן" leaves the library as it was, and keeps the edit', async () => {
        const { store, current } = await setup(sixSmall(), [schnitzel]);
        await editCalories('510');
        fireEvent.click(btn('לא לעדכן'));
        await flush();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(store().library).toEqual([schnitzel]);
        expect(current()!.items[0]).toMatchObject({ calories: 510, editedByUser: true, libraryItemId: 'sch' });
      });

      it('updates the value per 100 g by the weight the user gives, keeping the unit', async () => {
        const { store } = await setup(sixSmall(), [schnitzel]);
        await editCalories('510', '36');
        const amount = screen.getByLabelText('כמה גרם היו ב"6 שניצלים קטנים"?');
        expect(btn('עדכון לפי הכמות').disabled).toBe(true);
        fireEvent.change(amount, { target: { value: '300' } });
        fireEvent.click(btn('עדכון לפי הכמות'));
        const dialog = screen.getByRole('dialog', { name: 'לעדכן במאגר?' });
        expect(dialog.textContent).toContain('6 שניצלים קטנים (300 גרם) = 510 קלוריות');
        expect((within(dialog).getByLabelText('יחידה') as HTMLInputElement).value).toBe('100 גרם');
        fireEvent.click(within(dialog).getByRole('button', { name: 'עדכון' }));
        await flush();
        expect(store().library).toEqual([expect.objectContaining({ id: 'sch', unit: '100 גרם', caloriesPerUnit: 170, proteinPerUnit: 12 })]);
      });

      it('can save it as a separate item per unit instead, and links the entry to it', async () => {
        const { store, current } = await setup(sixSmall(), [schnitzel]);
        await editCalories('510', '36');
        fireEvent.click(btn('שמירה כפריט נפרד'));
        const dialog = screen.getByRole('dialog', { name: 'לשמור במאגר?' });
        expect((within(dialog).getByLabelText('שם') as HTMLInputElement).value).toBe('שניצלים קטנים');
        expect((within(dialog).getByLabelText('יחידה') as HTMLInputElement).value).toBe('שניצלים קטנים');
        fireEvent.click(within(dialog).getByRole('button', { name: 'שמירה' }));
        await flush();
        const added = store().library.find((l) => l.id !== 'sch')!;
        expect(added).toMatchObject({ caloriesPerUnit: 85, mealTypes: ['dinner'] });
        expect(store().library.find((l) => l.id === 'sch')).toEqual(schnitzel);
        expect(current()!.items[0].libraryItemId).toBe(added.id);
      });

      it('asks for the number of units for an item per unit given in grams', async () => {
        const { store } = await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'sch', quantity: '300 גרם', calories: 600 })] }), [libItem('sch', { unit: 'יחידה' })]);
        await editCalories('510');
        expect(screen.getByRole('dialog', { name: 'היחידות לא תואמות' })).toBeTruthy();
        expect(screen.getByLabelText('כמה פעמים "יחידה" היו ב"300 גרם"?')).toBeTruthy();
        expect(store().library[0]).toMatchObject({ unit: 'יחידה', caloriesPerUnit: 100 });
      });
    });

    describe('of a library item with variants', () => {
      const variants = [{ id: 's', label: 'קטן', caloriesPerUnit: 100 }, { id: 'l', label: 'גדול', caloriesPerUnit: 300 }];
      const burekas = libItem('b', { variants, caloriesPerUnit: 100, unit: 'יחידה' });

      it('offers to update the variant eaten', async () => {
        const { store } = await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'b', variantId: 'l', quantity: '2 יחידות', calories: 600 })] }), [burekas]);
        await editCalories('800');
        fireEvent.click(btn('עדכון'));
        await flush();
        expect(store().library[0].variants!.map((v) => v.caloriesPerUnit)).toEqual([100, 400]);
      });

      it('asks, and changes nothing, when the amount isn\'t in the item\'s unit', async () => {
        const { store } = await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'b', variantId: 'l', quantity: '100 גרם', calories: 600 })] }), [burekas]);
        await editCalories('800');
        expect(screen.getByRole('dialog', { name: 'היחידות לא תואמות' })).toBeTruthy();
        expect(store().library).toEqual([burekas]);
      });

      it('updates the variant eaten by the number of units the user gives', async () => {
        const { store } = await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'b', variantId: 'l', quantity: '100 גרם', calories: 600 })] }), [burekas]);
        await editCalories('800');
        fireEvent.change(screen.getByLabelText(/כמה פעמים "יחידה"/), { target: { value: '2' } });
        fireEvent.click(btn('עדכון לפי הכמות'));
        fireEvent.click(btn('עדכון'));
        await flush();
        expect(store().library[0]).toMatchObject({ unit: 'יחידה' });
        expect(store().library[0].variants!.map((v) => v.caloriesPerUnit)).toEqual([100, 400]);
      });

      it('offers nothing when the variant isn\'t known', async () => {
        await setup(entry('e', { items: [entryItem('a', { libraryItemId: 'b', quantity: '2 יחידות', calories: 600 })] }), [burekas]);
        await editCalories('800');
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    });
  });

  describe('the safety margin', () => {
    const withMargin = entryItem('a', { name: 'קורנפלקס', quantity: '45 גרם', calories: 179, protein: 3, marginPercent: 5, marginCalories: 9 });

    it('shows the margin included in the calories', async () => {
      await setup(entry('e', { items: [withMargin] }));
      expect(screen.getByText('כולל מרווח ביטחון של 5% (+9)')).toBeTruthy();
    });

    it('shows nothing for an item without a margin', async () => {
      await setup(entry('e'));
      expect(screen.queryByText(/מרווח ביטחון/)).toBeNull();
      expect(screen.queryByRole('button', { name: 'בלי מרווח' })).toBeNull();
    });

    it('can be removed, which marks the item as edited and offers the exact value to the library', async () => {
      const { current } = await setup(entry('e', { items: [withMargin] }));
      fireEvent.click(btn('בלי מרווח'));
      await flush();
      expect(current()!.items[0]).toMatchObject({ calories: 170, protein: 3, editedByUser: true });
      expect(current()!.items[0]).not.toHaveProperty('marginPercent');
      expect(current()!.items[0]).not.toHaveProperty('marginCalories');
      expect(screen.queryByText(/מרווח ביטחון/)).toBeNull();
      expect(screen.getByRole('dialog', { name: 'לשמור במאגר?' }).textContent).toContain('45 גרם = 170 קלוריות');
    });

    it('goes away when the calories are edited by hand, and stays when only the protein is', async () => {
      const { current } = await setup(entry('e', { items: [withMargin] }));
      await editCalories('179', '4');
      expect(current()!.items[0]).toMatchObject({ marginCalories: 9, protein: 4 });
      await editCalories('150');
      expect(current()!.items[0]).toMatchObject({ calories: 150 });
      expect(current()!.items[0]).not.toHaveProperty('marginCalories');
    });
  });

  describe('deleting', () => {
    it('deletes one item of several, after asking', async () => {
      const { current } = await setup(entry('e', { items: [entryItem('a', { name: 'ביצה' }), entryItem('b', { name: 'לחם' })] }));
      fireEvent.click(screen.getAllByRole('button', { name: 'מחיקת פריט' })[0]);
      const dialog = screen.getByRole('dialog', { name: 'למחוק את הפריט?' });
      expect(dialog.textContent).toContain('ביצה');
      fireEvent.click(within(dialog).getByRole('button', { name: 'מחיקה' }));
      await flush();
      expect(current()!.items.map((i) => i.name)).toEqual(['לחם']);
      // Changed by hand, so recalculating the day leaves it alone.
      expect(current()!.editedByUser).toBe(true);
    });

    it('keeps the item when cancelled', async () => {
      const { current } = await setup(entry('e', { items: [entryItem('a'), entryItem('b')] }));
      fireEvent.click(screen.getAllByRole('button', { name: 'מחיקת פריט' })[0]);
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ביטול' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(current()!.items).toHaveLength(2);
    });

    it('deleting the only item deletes the entry', async () => {
      const { current } = await setup(entry('e', { title: 'חביתה' }));
      fireEvent.click(btn('מחיקת פריט'));
      const dialog = screen.getByRole('dialog', { name: 'למחוק את הרישום?' });
      expect(dialog.textContent).toContain('הפריט היחיד');
      fireEvent.click(within(dialog).getByRole('button', { name: 'מחיקה' }));
      await flush();
      expect(current()).toBeUndefined();
    });

    it('deletes the entry, after asking', async () => {
      const { current } = await setup(entry('e', { title: 'חביתה', items: [entryItem('a', { calories: 300 })] }));
      fireEvent.click(btn(/מחיקת הרישום/));
      const dialog = screen.getByRole('dialog', { name: 'למחוק את הרישום?' });
      expect(dialog.textContent).toContain('"חביתה" (300 קלוריות)');
      fireEvent.click(within(dialog).getByRole('button', { name: 'ביטול' }));
      expect(current()).toBeTruthy();
      fireEvent.click(btn(/מחיקת הרישום/));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'מחיקה' }));
      await flush();
      expect(current()).toBeUndefined();
    });
  });

  describe('the time', () => {
    it('sets a time on the entry\'s day', async () => {
      const { current } = await setup(entry('e', { date: YESTERDAY }));
      fireEvent.change(screen.getByLabelText('שעה'), { target: { value: '19:45' } });
      await flush();
      expect(current()!.eatenAt).toBe(new Date(2026, 10, 3, 19, 45).toISOString());
    });

    it('goes back to no time of its own', async () => {
      const { current } = await setup(entry('e', { eatenAt: new Date(2026, 10, 4, 7, 15).toISOString() }));
      expect((screen.getByLabelText('שעה') as HTMLInputElement).value).toBe('07:15');
      fireEvent.click(btn(/^חזרה ל/));
      await flush();
      expect(current()).not.toHaveProperty('eatenAt');
    });
  });

  describe('a planned entry', () => {
    it('is marked and can\'t be confirmed before its day', async () => {
      await setup(entry('e', { date: TOMORROW, planned: true }));
      expect(screen.getByText('מתוכנן')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /אכלתי/ })).toBeNull();
    });

    it('confirming it counts it, at the time it was confirmed', async () => {
      const { current } = await setup(entry('e', { date: TODAY, planned: true }));
      fireEvent.click(btn(/אכלתי/));
      await flush();
      expect(current()).not.toHaveProperty('planned');
      expect(current()!.eatenAt).toBe(NOW.toISOString());
    });

    it('keeps a time it already had', async () => {
      const eatenAt = new Date(2026, 10, 4, 9, 0).toISOString();
      const { current } = await setup(entry('e', { planned: true, eatenAt }));
      fireEvent.click(btn(/אכלתי/));
      await flush();
      expect(current()!.eatenAt).toBe(eatenAt);
    });

    it('doesn\'t give an earlier day\'s entry today\'s time', async () => {
      const { current } = await setup(entry('e', { date: YESTERDAY, planned: true }));
      fireEvent.click(btn(/אכלתי/));
      await flush();
      expect(current()).not.toHaveProperty('planned');
      expect(current()).not.toHaveProperty('eatenAt');
    });
  });

  describe('correcting the estimate', () => {
    it('lists the corrections the entry was given', async () => {
      await setup(entry('e', { corrections: ['בלי עגבניות', 'יותר טחינה'] }));
      expect(screen.getByText('בלי עגבניות')).toBeTruthy();
      expect(screen.getByText('יותר טחינה')).toBeTruthy();
    });

    it('is offered only when the screen can send it', async () => {
      await setup(entry('e'));
      expect(screen.queryByRole('button', { name: /תיקון החישוב/ })).toBeNull();
    });

    it('sends what the user wrote, trimmed, and closes the form', async () => {
      const onCorrect = vi.fn();
      await setup(entry('e'), [], { onCorrect });
      fireEvent.click(btn(/תיקון החישוב/));
      const send = btn('שליחה');
      expect(send.disabled).toBe(true);
      fireEvent.change(screen.getByLabelText('מה לא מדויק?'), { target: { value: '  בעצם זה היה יותר מ-3 כפות ' } });
      fireEvent.click(send);
      expect(onCorrect).toHaveBeenCalledWith('בעצם זה היה יותר מ-3 כפות');
      expect(screen.queryByLabelText('מה לא מדויק?')).toBeNull();
      expect(btn(/מחיקת הרישום/)).toBeTruthy();
    });

    it('limits how long a note can be', async () => {
      await setup(entry('e'), [], { onCorrect: vi.fn() });
      fireEvent.click(btn(/תיקון החישוב/));
      expect((screen.getByLabelText('מה לא מדויק?') as HTMLTextAreaElement).maxLength).toBe(500);
    });

    it('cancelling sends nothing', async () => {
      const onCorrect = vi.fn();
      await setup(entry('e'), [], { onCorrect });
      fireEvent.click(btn(/תיקון החישוב/));
      fireEvent.change(screen.getByLabelText('מה לא מדויק?'), { target: { value: 'יותר' } });
      fireEvent.click(btn('ביטול'));
      expect(onCorrect).not.toHaveBeenCalled();
      expect(btn(/תיקון החישוב/)).toBeTruthy();
    });
  });

  describe('security', () => {
    const XSS = '<img src=x onerror="globalThis.__xss = 1"><script>globalThis.__xss = 1</script>';

    it('shows markup from the AI, a backup or the user as text, never as HTML', async () => {
      const { container } = await setup(entry('e', {
        title: XSS,
        originalText: XSS,
        clarifications: [{ question: XSS, answer: XSS }],
        corrections: [XSS],
        items: [entryItem('a', { name: XSS, quantity: XSS, assumption: XSS })],
      }));
      expect(container.querySelector('img, script')).toBeNull();
      expect(container.textContent).toContain(XSS);
      expect((globalThis as Record<string, unknown>).__xss).toBeUndefined();
    });
  });
});
