import { describe, expect, it } from 'vitest';
import { formatApprovalTime } from './approval-time';

describe('formatApprovalTime', () => {
  it('shows a dash when nothing has been decided yet', () => {
    expect(formatApprovalTime(null)).toBe('—');
    expect(formatApprovalTime(undefined)).toBe('—');
  });

  // Seven seconds is a real turnaround, not zero: it must not read "0 h".
  it('says under a minute for a near-instant decision', () => {
    expect(formatApprovalTime(0.002)).toBe('< 1 min');
    expect(formatApprovalTime(0)).toBe('< 1 min');
  });

  it('gives minutes under an hour', () => {
    expect(formatApprovalTime(0.25)).toBe('15 min');
    expect(formatApprovalTime(0.999)).toBe('60 min');
  });

  it('gives hours to one decimal from an hour up', () => {
    expect(formatApprovalTime(1)).toBe('1 h');
    expect(formatApprovalTime(2.46)).toBe('2.5 h');
    expect(formatApprovalTime(26)).toBe('26 h');
  });
});
