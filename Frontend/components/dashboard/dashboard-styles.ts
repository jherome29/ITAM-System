// Shared finish for the cards on a workspace dashboard, so every role's dashboard reads
// as the same page. Applied on top of MetricCard and Panel, which carry the base surface.

/** The blue-tinted border and lift a dashboard card has over a plain surface. */
export const DASHBOARD_CARD = 'border-(--dashboard-border)! shadow-md! shadow-blue-800/10!';

/** A tighter Panel header for dashboard lists. */
export const DASHBOARD_PANEL_HEADER = 'gap-2! px-4 py-2.5!';

/** The "View all →" pill at the right of a dashboard Panel header. */
export const DASHBOARD_ACTION =
  'inline-flex min-h-9 shrink-0 self-start items-center sm:self-auto gap-1.5 rounded-full bg-blue-50 px-3 text-xs font-bold text-blue-700 transition hover:bg-blue-100';

/** The KPI row: two up on a phone, four across once the page is wide enough. */
export const DASHBOARD_METRICS_GRID = 'grid gap-3 min-[360px]:grid-cols-2 @[48rem]:grid-cols-4';
