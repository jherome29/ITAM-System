/**
 * The average approval turnaround as a reader expects it. "0 h" used to stand for both
 * "nothing decided yet" and "decided within seconds"; now the first reads "—" and a
 * sub-hour average is given in minutes.
 */
export function formatApprovalTime(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return '—';
  const minutes = hours * 60;
  if (minutes < 1) return '< 1 min';
  if (hours < 1) return `${Math.round(minutes)} min`;
  return `${Math.round(hours * 10) / 10} h`;
}
