// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TODAY, TOMORROW, freezeDate } from './helpers/ui';
import { DayPicker } from '../src/components/DayPicker';

const setup = (value = TODAY, min = '2026-08-01', max = TOMORROW) => {
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(<DayPicker value={value} min={min} max={max} onPick={onPick} onClose={onClose} />);
  return { onPick, onClose };
};
const btn = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const month = () => screen.getByRole('dialog').querySelector('[aria-live]')!.textContent;

beforeEach(() => freezeDate());

describe('DayPicker', () => {
  it('opens on the month of the day shown, with that day marked', () => {
    setup('2026-09-14');
    expect(month()).toBe('ספטמבר 2026');
    expect(btn('14 בספטמבר 2026').getAttribute('aria-pressed')).toBe('true');
    expect(btn('15 בספטמבר 2026').getAttribute('aria-pressed')).toBe('false');
  });

  it('lays the month out under its weekdays, Sunday first', () => {
    setup();
    const grid = screen.getByRole('dialog').querySelector('.grid')!;
    // November 2026 starts on a Sunday, so no blank cells come before the 1st.
    expect(grid.children[7].textContent).toBe('1');
    expect(screen.getAllByRole('button', { name: /בנובמבר 2026$/ })).toHaveLength(30);
  });

  it('picks a day', () => {
    const { onPick } = setup();
    fireEvent.click(btn('3 בנובמבר 2026'));
    expect(onPick).toHaveBeenCalledWith('2026-11-03');
  });

  it('goes back months, down to the first one allowed', () => {
    const { onPick } = setup();
    for (const m of ['אוקטובר 2026', 'ספטמבר 2026', 'אוגוסט 2026']) {
      fireEvent.click(btn('חודש קודם'));
      expect(month()).toBe(m);
    }
    expect(btn('חודש קודם').disabled).toBe(true);
    fireEvent.click(btn('1 באוגוסט 2026'));
    expect(onPick).toHaveBeenCalledWith('2026-08-01');
  });

  it('can\'t pick a day after the last one allowed, or go to a later month', () => {
    setup();
    expect(btn('5 בנובמבר 2026').disabled).toBe(false);
    expect(btn('6 בנובמבר 2026').disabled).toBe(true);
    expect(btn('חודש הבא').disabled).toBe(true);
  });

  it('goes forward a month', () => {
    setup('2026-09-14');
    fireEvent.click(btn('חודש הבא'));
    expect(month()).toBe('אוקטובר 2026');
  });

  it('jumps to today', () => {
    const { onPick } = setup('2026-09-14');
    fireEvent.click(btn('היום'));
    expect(onPick).toHaveBeenCalledWith(TODAY);
  });

  it('closes without picking', () => {
    const { onPick, onClose } = setup();
    fireEvent.click(btn('ביטול'));
    expect(onClose).toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });
});
