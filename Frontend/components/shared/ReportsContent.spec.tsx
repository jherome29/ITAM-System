import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ALL_REPORT_TYPES, ReportsContent } from './ReportsContent';

// CICC asked for reports that can be scoped to a period, not just the whole
// history every time (CLAUDE.md 7.1). Physical Count Summary is a snapshot of
// what's on the books right now, so a date range would not mean anything for it.
describe('ALL_REPORT_TYPES — date range support', () => {
  it('gives every history-style report a date it filters by', () => {
    const withoutRange = ALL_REPORT_TYPES.filter((r) => r.value !== 'PHYSICAL_COUNT');
    for (const report of withoutRange) {
      expect(report.dateFilterLabel, report.value).toBeTruthy();
    }
  });

  it('leaves Physical Count Summary without a date filter — it is a snapshot, not a log', () => {
    const snapshot = ALL_REPORT_TYPES.find((r) => r.value === 'PHYSICAL_COUNT');
    expect(snapshot?.dateFilterLabel).toBeNull();
  });
});

describe('ReportsContent', () => {
  it('shows no date range fieldset before a report is chosen', () => {
    const html = renderToStaticMarkup(<ReportsContent eyebrow="Reports" />);
    expect(html).not.toContain('Date range —');
  });

  it('lists every report CICC asked for', () => {
    const html = renderToStaticMarkup(<ReportsContent eyebrow="Reports" />);
    for (const report of ALL_REPORT_TYPES) {
      expect(html).toContain(report.label);
    }
  });
});
