const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Turn a query-string date bound into a Date, or undefined if it cannot be
 * parsed. A date-only string is expanded to the edge of that UTC day so a
 * single-day range (start === end) still matches entries logged during it.
 */
export function parseDateBound(
  value: string | undefined,
  edge: 'start' | 'end',
): Date | undefined {
  if (!value) return undefined;
  const iso = DATE_ONLY.test(value)
    ? `${value}T${edge === 'start' ? '00:00:00.000' : '23:59:59.999'}Z`
    : value;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}
