import { addDays, dateKey, weekday } from './dates.ts';

export type Holiday = { date: string; name: string; kind: '祝日' | '振替休日' | '国民の休日' };

function monday(year: number, month: number, occurrence: number): string {
  const first = dateKey(year, month, 1);
  return addDays(first, (1 - weekday(first) + 7) % 7 + (occurrence - 1) * 7);
}

function equinoxDay(year: number, base: number): number {
  const elapsed = year - 1980;
  return Math.floor(base + 0.242194 * elapsed - Math.floor(elapsed / 4));
}

export function japaneseHolidays(year: number): Holiday[] {
  if (!Number.isInteger(year) || year < 2016 || year > 2099) {
    throw new RangeError('祝日は2016〜2099年を計算できます。');
  }

  const national = new Map<string, string>([
    [dateKey(year, 1, 1), '元日'],
    [monday(year, 1, 2), '成人の日'],
    [dateKey(year, 2, 11), '建国記念の日'],
    [dateKey(year, 3, equinoxDay(year, 20.8431)), '春分の日'],
    [dateKey(year, 4, 29), '昭和の日'],
    [dateKey(year, 5, 3), '憲法記念日'],
    [dateKey(year, 5, 4), 'みどりの日'],
    [dateKey(year, 5, 5), 'こどもの日'],
    [monday(year, 9, 3), '敬老の日'],
    [dateKey(year, 9, equinoxDay(year, 23.2488)), '秋分の日'],
    [dateKey(year, 11, 3), '文化の日'],
    [dateKey(year, 11, 23), '勤労感謝の日'],
  ]);

  if (year <= 2018) national.set(dateKey(year, 12, 23), '天皇誕生日');
  if (year >= 2020) national.set(dateKey(year, 2, 23), '天皇誕生日');
  if (year === 2019) {
    national.set(dateKey(year, 5, 1), '天皇の即位の日');
    national.set(dateKey(year, 10, 22), '即位礼正殿の儀の行われる日');
  }

  const olympic = year === 2020 ? [23, 24, 10] : year === 2021 ? [22, 23, 8] : null;
  if (olympic) {
    const [marine, sports, mountain] = olympic;
    national.set(dateKey(year, 7, marine), '海の日');
    national.set(dateKey(year, 7, sports), 'スポーツの日');
    national.set(dateKey(year, 8, mountain), '山の日');
  } else {
    national.set(monday(year, 7, 3), '海の日');
    national.set(dateKey(year, 8, 11), '山の日');
    national.set(monday(year, 10, 2), year < 2020 ? '体育の日' : 'スポーツの日');
  }

  const holidays = new Map<string, Holiday>();
  for (const [date, name] of national) holidays.set(date, { date, name, kind: '祝日' });
  for (const date of national.keys()) {
    if (weekday(date) === 0) {
      let substitute = addDays(date, 1);
      while (national.has(substitute)) substitute = addDays(substitute, 1);
      holidays.set(substitute, { date: substitute, name: '振替休日', kind: '振替休日' });
    }
    const between = addDays(date, 1);
    if (!holidays.has(between) && national.has(addDays(date, 2))) {
      holidays.set(between, { date: between, name: '国民の休日', kind: '国民の休日' });
    }
  }
  return [...holidays.values()].sort((a, b) => a.date.localeCompare(b.date));
}
