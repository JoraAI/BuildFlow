import { addCalendarDays, parseDateOnlyToDate, shipBySla, worstSla } from '@buildflow/shared';
import {
  invoiceLineMatchScore,
  mailroomIncomingPreviewFromExtract,
} from '../../services/inbound-mailroom.service';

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

  it('invoice line match prefers packaging SKU tokens in description', () => {
    expect(
      invoiceLineMatchScore('MS ERW Pipe 50mm NB (ERW-50)', 'MS ERW Pipe 50mm NB'),
    ).toBeGreaterThanOrEqual(0.75);
    expect(invoiceLineMatchScore('TMT Bar Fe500 10mm (TMT-10MM)', 'TMT Bar Fe500 10mm')).toBeGreaterThanOrEqual(
      0.75,
    );
  });

  it('incoming preview parses extract lines for mailroom cards', () => {
    const preview = mailroomIncomingPreviewFromExtract({
      customerName: 'Acme',
      externalPoNumber: 'PO-9',
      lines: [{ description: 'Widget A' }, { description: 'Widget B' }, { description: '  ' }],
    });
    expect(preview.customerName).toBe('Acme');
    expect(preview.externalPoNumber).toBe('PO-9');
    expect(preview.lineCount).toBe(3);
    expect(preview.itemPreview).toEqual(['Widget A', 'Widget B']);
  });

  it('auto-packaging idle threshold uses default ship-by window', () => {
    const received = parseDateOnlyToDate('2026-12-15');
    const cutoffForToday = parseDateOnlyToDate(addCalendarDays(today, -3));
    expect(received <= cutoffForToday).toBe(true);
    const fresh = parseDateOnlyToDate('2026-12-18');
    expect(fresh <= cutoffForToday).toBe(false);
  });
});