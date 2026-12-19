export const TOKYO_TIME_ZONE = 'Asia/Tokyo';

const tokyoDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: TOKYO_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function dateKey(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const instant = new Date(`${date}T00:00:00Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function todayInTokyo(now = new Date()): string {
  const parts = tokyoDate.formatToParts(now);
  return ['year', 'month', 'day'].map((key) => parts.find((part) => part.type === key)?.value).join('-');
}

export type HistoryPeriod = 5 | 10 | 20 | 30;

export function historyRange(period: HistoryPeriod, now = new Date()) {
  const today = todayInTokyo(now);
  const firstYear = Number(today.slice(0, 4)) - period;
  const lastYear = firstYear + period - 1;
  const paddedEnd = dateKey(lastYear + 1, 1, 3);
  const yesterday = addDays(today, -1);
  return {
    firstYear,
    lastYear,
    startDate: dateKey(firstYear - 1, 12, 29),
    endDate: paddedEnd < yesterday ? paddedEnd : yesterday,
  };
}
