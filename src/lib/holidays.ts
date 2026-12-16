import type { IsoDate } from '@/lib/services/schedule';

const WEEKDAY_SUNDAY = 0;

function iso(year: number, month: number, day: number): IsoDate {
  const date = new Date(year, month - 1, day);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` as IsoDate;
}

/**
 * 日本の祝日の名前。2022年以降の法律（天皇誕生日は2月23日、スポーツの日）に合わせた規則で求める。
 * 春分・秋分は 1980〜2099年に使える近似式。振替休日と国民の休日も含む。2022年より前は空を返す。
 */
export function holidayName(date: IsoDate): string | null {
  const year = Number(date.slice(0, 4));
  if (year < 2022) return null;
  // その月の第 n 月曜日の日付
  const monday = (month: number, nth: number) =>
    1 + ((8 - new Date(year, month - 1, 1).getDay()) % 7) + 7 * (nth - 1);
  const base = new Map<IsoDate, string>([
    [iso(year, 1, 1), '元日'],
    [iso(year, 1, monday(1, 2)), '成人の日'],
    [iso(year, 2, 11), '建国記念の日'],
    [iso(year, 2, 23), '天皇誕生日'],
    [
      iso(year, 3, Math.floor(20.8431 + 0.242194 * (year - 1980)) - Math.floor((year - 1980) / 4)),
      '春分の日',
    ],
    [iso(year, 4, 29), '昭和の日'],
    [iso(year, 5, 3), '憲法記念日'],
    [iso(year, 5, 4), 'みどりの日'],
    [iso(year, 5, 5), 'こどもの日'],
    [iso(year, 7, monday(7, 3)), '海の日'],
    [iso(year, 8, 11), '山の日'],
    [iso(year, 9, monday(9, 3)), '敬老の日'],
    [
      iso(year, 9, Math.floor(23.2488 + 0.242194 * (year - 1980)) - Math.floor((year - 1980) / 4)),
      '秋分の日',
    ],
    [iso(year, 10, monday(10, 2)), 'スポーツの日'],
    [iso(year, 11, 3), '文化の日'],
    [iso(year, 11, 23), '勤労感謝の日'],
  ]);
  const all = new Map(base);
  for (const day of base.keys()) {
    const [y, m, d] = day.split('-').map(Number);
    if (new Date(y, m - 1, d).getDay() === WEEKDAY_SUNDAY) {
      // 日曜の祝日は、次の祝日でない日が振替休日
      let next = 1;
      while (base.has(iso(y, m, d + next))) next += 1;
      all.set(iso(y, m, d + next), '振替休日');
    }
    // 祝日にはさまれた平日（日曜でない）は国民の休日
    const between = iso(y, m, d + 1);
    const [by, bm, bd] = between.split('-').map(Number);
    if (
      base.has(iso(y, m, d + 2)) &&
      !base.has(between) &&
      new Date(by, bm - 1, bd).getDay() !== WEEKDAY_SUNDAY
    ) {
      all.set(between, '国民の休日');
    }
  }
  return all.get(date) ?? null;
}
