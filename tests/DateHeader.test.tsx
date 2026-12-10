// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TODAY, TOMORROW, YESTERDAY, freezeDate } from './helpers/ui';
import { DateHeader } from '../src/components/DateHeader';

const setup = (date: string) => {
  const onChange = vi.fn();
  render(<DateHeader date={date} onChange={onChange} />);
  return onChange;
};
const next = () => screen.getByRole('button', { name: 'יום הבא' }) as HTMLButtonElement;

beforeEach(() => freezeDate());

describe('DateHeader', () => {
  it.each([[YESTERDAY, 'אתמול'], [TODAY, 'היום'], [TOMORROW, 'מחר']])('labels %s as %s', (date, label) => {
    setup(date);
    expect(screen.getByRole('button', { name: 'חזרה להיום' }).textContent).toBe(label);
  });

  it('moves a day back', () => {
    const onChange = setup(TODAY);
    fireEvent.click(screen.getByRole('button', { name: 'יום קודם' }));
    expect(onChange).toHaveBeenCalledWith(YESTERDAY);
  });

  it('moves a day forward', () => {
    const onChange = setup(TODAY);
    fireEvent.click(next());
    expect(onChange).toHaveBeenCalledWith(TOMORROW);
  });

  it('stops at tomorrow', () => {
    setup(TOMORROW);
    expect(next().disabled).toBe(true);
  });

  it('goes back to today from the label', () => {
    const onChange = setup(YESTERDAY);
    fireEvent.click(screen.getByRole('button', { name: 'חזרה להיום' }));
    expect(onChange).toHaveBeenCalledWith(TODAY);
  });
});

describe('DateHeader calendar', () => {
  const openCalendar = () => fireEvent.click(screen.getByRole('button', { name: 'בחירת יום מלוח שנה' }));

  it('jumps to a day far back, and closes', () => {
    const onChange = setup(TODAY);
    openCalendar();
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'חודש קודם' }));
    fireEvent.click(screen.getByRole('button', { name: '1 באוגוסט 2026' }));
    expect(onChange).toHaveBeenCalledWith('2026-08-01');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('goes no further back than August 2026', () => {
    setup('2026-08-10');
    openCalendar();
    expect((screen.getByRole('button', { name: 'חודש קודם' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reaches a day before that, if the arrows already went there', () => {
    setup('2026-07-20');
    openCalendar();
    expect((screen.getByRole('button', { name: '20 ביולי 2026' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: '19 ביולי 2026' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('goes up to tomorrow', () => {
    setup(TODAY);
    openCalendar();
    expect((screen.getByRole('button', { name: '5 בנובמבר 2026' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: '6 בנובמבר 2026' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('closes without changing the day', () => {
    const onChange = setup(TODAY);
    openCalendar();
    fireEvent.click(screen.getByRole('button', { name: 'ביטול' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
