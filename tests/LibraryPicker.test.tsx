// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { libItem } from './helpers/ui';
import { LibraryPicker, PickedFood } from '../src/components/LibraryPicker';

const library = [
  libItem('pasta', { name: 'פסטה', unit: '100 גרם' }),
  libItem('sauce', { name: 'בולונז', aliases: ['רוטב בשר'], unit: 'מצקת' }),
  libItem('water', { name: 'מים', caloriesPerUnit: 0 }),
];
const search = () => screen.getByRole('textbox', { name: 'חיפוש במאגר' }) as HTMLInputElement;

describe('LibraryPicker', () => {
  it('lists the foods matching by name or alias, and picks one', () => {
    const onPick = vi.fn();
    render(<LibraryPicker library={library} exclude={[]} placeholder="חיפוש" onPick={onPick} />);
    expect(screen.queryByRole('listitem')).toBeNull();
    fireEvent.change(search(), { target: { value: 'רוטב' } });
    fireEvent.click(screen.getByRole('button', { name: 'בולונז · מצקת' }));
    expect(onPick).toHaveBeenCalledWith(library[1]);
    expect(search().value).toBe('');
  });

  it('leaves out picked foods and foods without calories', () => {
    render(<LibraryPicker library={library} exclude={['pasta']} placeholder="חיפוש" onPick={() => {}} />);
    fireEvent.change(search(), { target: { value: 'פסטה' } });
    expect(screen.getByText('לא נמצא במאגר.')).toBeTruthy();
    fireEvent.change(search(), { target: { value: 'מים' } });
    expect(screen.getByText('לא נמצא במאגר.')).toBeTruthy();
  });
});

describe('PickedFood', () => {
  it('offers the variants when there are a few, and removes', () => {
    const item = libItem('b', { name: 'בורקס', variants: [{ id: 'v1', label: 'גדול', caloriesPerUnit: 300 }, { id: 'v2', label: 'קטן', caloriesPerUnit: 150 }] });
    const onVariant = vi.fn();
    const onRemove = vi.fn();
    render(<PickedFood part={{ item, variant: item.variants![0] }} onVariant={onVariant} onRemove={onRemove} />);
    expect(screen.getByRole('button', { name: 'גדול' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'קטן' }));
    expect(onVariant).toHaveBeenCalledWith(item.variants![1]);
    fireEvent.click(screen.getByRole('button', { name: 'הסרת בורקס' }));
    expect(onRemove).toHaveBeenCalled();
  });

  it('shows no choice for a food with one variant or none', () => {
    render(<PickedFood part={{ item: library[0] }} onVariant={() => {}} onRemove={() => {}} />);
    expect(screen.queryByRole('group')).toBeNull();
  });
});
