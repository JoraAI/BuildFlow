import { addCalendarDays, shipBySla, worstSla } from '../utils/mailroom-sla';

describe('mailroom SLA helpers', () => {
  it('flags overdue when today is after ship-by', () => {
    expect(shipBySla('2026-01-01', '2026-01-02')).toBe('overdue');
  });

  it('flags due_soon within one calendar day', () => {
    expect(shipBySla('2026-01-03', '2026-01-02')).toBe('due_soon');
    expect(shipBySla('2026-01-02', '2026-01-02')).toBe('due_soon');
  });

  it('returns ok when more than one day remain', () => {
    expect(shipBySla('2026-01-05', '2026-01-02')).toBe('ok');
  });

  it('adds calendar days on UTC date-only strings', () => {
    expect(addCalendarDays('2026-01-01', 3)).toBe('2026-01-04');
  });

  it('picks worst SLA across lines', () => {
    expect(worstSla(['ok', 'due_soon'])).toBe('due_soon');
    expect(worstSla(['ok', 'overdue'])).toBe('overdue');
  });
});