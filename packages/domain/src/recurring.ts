// Recurring journals (plan T-16g, default D-39): a template creates a DRAFT journal on each due date; drafts are then posted
// like any other journal (approval rules included). Day-of-month is kept, clamped to the month's last day (31 -> 28 Feb).

export const RECURRING_FREQUENCIES = ['MONTHLY', 'QUARTERLY', 'YEARLY'] as const;
export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number];

const MONTHS: Record<RecurringFrequency, number> = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 };

const iso = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The run after `date`: the same day of month (clamped) one interval later. */
export function nextRunDate(date: string, frequency: RecurringFrequency, dayOfMonth: number): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const months = y * 12 + (m - 1) + MONTHS[frequency];
  const ny = Math.floor(months / 12);
  const nm = (months % 12) + 1;
  return iso(ny, nm, Math.min(dayOfMonth, lastDay(ny, nm)));
}

/** Every run date from `nextRun` up to `asOf` (inclusive) and not after `endDate`, at most `max`, with the run after them. */
export function dueRuns(nextRun: string, asOf: string, frequency: RecurringFrequency, dayOfMonth: number, endDate: string | null, max = 24): { dates: string[]; next: string } {
  const dates: string[] = [];
  let next = nextRun;
  while (next <= asOf && (!endDate || next <= endDate) && dates.length < max) {
    dates.push(next);
    next = nextRunDate(next, frequency, dayOfMonth);
  }
  return { dates, next };
}
