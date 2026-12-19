import { addCalendarDays, shipBySla, worstSla } from '@buildflow/shared';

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
});