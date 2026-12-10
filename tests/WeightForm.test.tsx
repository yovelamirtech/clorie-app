// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TODAY, YESTERDAY, freezeDate } from './helpers/ui';
import { WeightForm } from '../src/components/WeightForm';

const setup = (props: { date?: string; current?: number; previous?: number } = {}) => {
  const fns = { onSave: vi.fn(), onDelete: vi.fn(), onCancel: vi.fn() };
  render(<WeightForm date={props.date ?? TODAY} current={props.current} previous={props.previous} {...fns} />);
  return fns;
};
const btn = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const input = () => screen.getByRole('textbox') as HTMLInputElement;
const type = (v: string) => fireEvent.change(input(), { target: { value: v } });

beforeEach(() => freezeDate());

describe('WeightForm', () => {
  it('names the day', () => {
    setup({ date: YESTERDAY });
    expect(screen.getByRole('dialog', { name: 'משקל: אתמול' })).toBeTruthy();
  });

  it('saves a typed weight, with a comma or a dot', () => {
    const { onSave } = setup();
    type('72,45');
    fireEvent.click(btn('שמירה'));
    expect(onSave).toHaveBeenCalledWith(72.45);
  });

  it('rounds to two decimals', () => {
    const { onSave } = setup();
    type('72.456');
    fireEvent.click(btn('שמירה'));
    expect(onSave).toHaveBeenCalledWith(72.46);
  });

  it.each(['', 'abc', '5', '1000'])('won\'t save %j', (v) => {
    const { onSave } = setup();
    type(v);
    expect(btn('שמירה').disabled).toBe(true);
    fireEvent.submit(input().form!);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('starts from the day\'s weight, and can delete it', () => {
    const { onDelete } = setup({ current: 71.2 });
    expect(input().value).toBe('71.2');
    fireEvent.click(btn('מחיקה'));
    expect(onDelete).toHaveBeenCalled();
  });

  it('offers no delete on a day without a weight', () => {
    setup();
    expect(screen.queryByRole('button', { name: 'מחיקה' })).toBeNull();
  });

  it('shows the previous weight as a hint', () => {
    setup({ previous: 73.04 });
    expect(input().placeholder).toBe('73');
    expect(screen.getByText(/בפעם הקודמת/).textContent).toBe('בפעם הקודמת: 73 ק״ג');
  });

  it('cancels', () => {
    const { onCancel, onSave } = setup();
    fireEvent.click(btn('ביטול'));
    expect(onCancel).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
});
