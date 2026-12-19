import { addCalendarDays, parseDateOnlyToDate, shipBySla, worstSla } from '@buildflow/shared';

/**
 * Mailroom board aggregation is integration-heavy; SLA bucketing is covered here
 * alongside packages/shared mailroom-sla tests.
 */
describe('mailroom board SLA buckets', () => {
  const today = '2026-12-19';

  it('line-level SLA from promised ship-by', () => {
    const shipBy = addCalendarDays(today, 3);
    expect(shipBySla(shipBy, today)).toBe('ok');
    expect(shipBySla(today, today)).toBe('due_soon');
    expect(shipBySla(addCalendarDays(today, -1), today)).toBe('overdue');
  });

  it('card SLA is worst of line SLAs', () => {
    const lines = [
      shipBySla(addCalendarDays(today, 5), today),
      shipBySla(today, today),
    ];
    expect(worstSla(lines)).toBe('due_soon');
  });

  it('auto-packaging idle threshold uses default ship-by window', () => {
    const received = parseDateOnlyToDate('2026-12-15');
    const cutoffForToday = parseDateOnlyToDate(addCalendarDays(today, -3));
    expect(received <= cutoffForToday).toBe(true);
    const fresh = parseDateOnlyToDate('2026-12-18');
    expect(fresh <= cutoffForToday).toBe(false);
  });
});