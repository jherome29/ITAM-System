import { describe, expect, it } from 'vitest';
import { bySlaDeadline, formatDate, formatDateTime, isPastSla, requisitionStatusLabel, requisitionTypeLabel, slaBadge } from './requisition-view';

// CICC works in Manila time (UTC+8), so an event logged at 00:45 local on the
// 16th is stored as 16:45 UTC on the 15th. formatDate() was written for
// date-only values ("2026-10-22") and read the UTC date out of whatever it was
// given, so lists that passed it a timestamp showed the previous day for
// anything between midnight and 8 AM while the drawers (formatDateTime) showed
// the right one.
describe('formatDate', () => {
  it('shows a date-only value as the same calendar day', () => {
    expect(formatDate('2026-10-22')).toBe('Oct 22, 2026');
  });

  it('shows a timestamp as the Manila day it happened on', () => {
    // 00:45 on Oct 16 in Manila
    expect(formatDate('2026-10-15T16:45:10.231Z')).toBe('Oct 16, 2026');
  });

  it('keeps a timestamp late in the Manila day on that day', () => {
    // 23:30 on Oct 15 in Manila
    expect(formatDate('2026-10-15T15:30:00.000Z')).toBe('Oct 15, 2026');
  });

  it('keeps midnight-UTC date columns on their own day', () => {
    expect(formatDate('2026-10-22T00:00:00.000Z')).toBe('Oct 22, 2026');
  });

  it('agrees with formatDateTime about which day it was', () => {
    const iso = '2026-10-15T16:45:10.231Z';
    expect(formatDateTime(iso)).toContain(formatDate(iso));
  });

  it('shows a dash for nothing and for rubbish', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate(undefined)).toBe('—');
    expect(formatDate('')).toBe('—');
    expect(formatDate('not a date')).toBe('—');
  });
});

// The Approving Officer owns the 24-hour SLA but their dashboard never said a request was
// past it; only the System Admin saw that.
describe('the approval SLA on the dashboard', () => {
  const now = new Date('2026-11-29T08:00:00Z');
  const req = (slaDeadline: string | null, status = 'pending_supervisor') => ({ status, slaDeadline });

  it('is past once the deadline has gone and the request still waits for the approver', () => {
    expect(isPastSla(req('2026-11-28T08:00:00Z'), now)).toBe(true);
    expect(isPastSla(req('2026-11-29T09:00:00Z'), now)).toBe(false);
  });

  it('no longer counts once the approver has decided, or with no deadline', () => {
    expect(isPastSla(req('2026-11-28T08:00:00Z', 'pending_fulfillment'), now)).toBe(false);
    expect(isPastSla(req(null), now)).toBe(false);
  });

  it('puts the oldest deadline first and requests with none last', () => {
    const sorted = bySlaDeadline([req(null), req('2026-11-29T09:00:00Z'), req('2026-10-09T00:00:00Z')]);
    expect(sorted.map((r) => r.slaDeadline)).toEqual(['2026-10-09T00:00:00Z', '2026-11-29T09:00:00Z', null]);
  });
});

describe('slaBadge', () => {
  const now = new Date('2026-11-29T08:00:00Z');
  const pending = (slaDeadline: string) => ({ status: 'pending_supervisor', slaDeadline });

  it('counts hours up to two days', () => {
    expect(slaBadge(pending('2026-11-29T03:00:00Z'), now)).toEqual({ label: 'Overdue by 5h', tone: 'red' });
    expect(slaBadge(pending('2026-11-29T11:00:00Z'), now)).toEqual({ label: 'Due in 3h', tone: 'amber' });
  });

  // A request seven weeks past its deadline read "Overdue by 1241h".
  it('counts days after that', () => {
    expect(slaBadge(pending('2026-10-08T23:00:00Z'), now)?.label).toBe('Overdue by 51d');
  });
});

// Found in the dry-run UAT (D-12): filters and the Type column showed the raw API values.
describe('plain-language status and type', () => {
  it('never shows an API code to a user', () => {
    expect(requisitionStatusLabel('pending_supervisor')).toBe('Awaiting approval');
    expect(requisitionStatusLabel('pending_fulfillment')).toBe('Approved — awaiting fulfillment');
    expect(requisitionTypeLabel('new')).toBe('New item');
    expect(requisitionTypeLabel('supply')).toBe('Supply');
    expect(requisitionTypeLabel('replacement')).toBe('Replacement');
  });

  it('makes a readable label out of a value it does not know', () => {
    expect(requisitionTypeLabel('some_new_kind')).toBe('Some new kind');
  });
});
