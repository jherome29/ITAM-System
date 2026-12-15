import { parseDateBound } from './date-range.util';

describe('parseDateBound', () => {
  it('lower-bounds a date-only value at the start of that UTC day', () => {
    expect(parseDateBound('2026-09-01', 'start')).toEqual(
      new Date('2026-09-01T00:00:00.000Z'),
    );
  });

  it('upper-bounds a date-only value at the end of that UTC day (inclusive)', () => {
    expect(parseDateBound('2026-09-30', 'end')).toEqual(
      new Date('2026-09-30T23:59:59.999Z'),
    );
  });

  it('returns undefined when no value is given', () => {
    expect(parseDateBound(undefined, 'start')).toBeUndefined();
  });

  it('returns undefined for an unparseable value instead of an Invalid Date', () => {
    expect(parseDateBound('not-a-date', 'start')).toBeUndefined();
  });

  it('uses a full ISO string verbatim', () => {
    expect(parseDateBound('2026-09-15T10:30:00.000Z', 'start')).toEqual(
      new Date('2026-09-15T10:30:00.000Z'),
    );
  });
});
