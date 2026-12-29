import { asc, like } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { workShiftDays, workShifts } from "../db/schema.js";
import { defaultSite, listSites } from "./sites.js";

/**
 * The shifts worked, each with its place's distance and its own length: what
 * Lön counts hours from, and Pendling the km. A day marked in the calendar
 * knows its place; a month with only a number of shifts has them all at the
 * ordinary one.
 */

export interface ShiftDay {
  date: string;
  siteId: number;
  /** This shift's length: its own if it has one, else the place's. */
  minutes: number;
  /** Both ways. */
  km: number;
}

/** The days marked (in a month, or all), in order. */
export function workedDays(db: Db, month?: string): ShiftDay[] {
  const sites = new Map(listSites(db).map((s) => [s.id, s]));
  const ordinary = defaultSite(db);
  return db
    .select()
    .from(workShiftDays)
    .where(month === undefined ? undefined : like(workShiftDays.date, `${month}-%`))
    .orderBy(asc(workShiftDays.date))
    .all()
    .map((d) => {
      const site = (d.siteId !== null && sites.get(d.siteId)) || ordinary;
      return { date: d.date, siteId: site.id, minutes: d.minutes ?? site.shiftMinutes, km: site.kmPerShift };
    });
}

export interface MonthWork {
  shifts: number;
  minutes: number;
  km: number;
  days: ShiftDay[];
  /** '7 × 7:40 + 7 × 8:00': the shifts by place and length, the ordinary place first. */
  lengths: { siteId: number; minutes: number; shifts: number }[];
}

/**
 * Every month with shifts entered. The number of shifts is what counts:
 * marking days sets it, but it can be typed over, and then the shifts without
 * a day are at the ordinary place, or the days marked too many scaled down.
 */
export function workByMonth(db: Db): Map<string, MonthWork> {
  const ordinary = defaultSite(db);
  const order = listSites(db).map((s) => s.id);
  const all = workedDays(db);
  return new Map(
    db
      .select()
      .from(workShifts)
      .all()
      .map(({ month, shifts }) => {
        const days = all.filter((d) => d.date.startsWith(month));
        const rest = Math.max(0, shifts - days.length);
        const share = days.length > shifts ? shifts / days.length : 1;
        const lengths = new Map<string, { siteId: number; minutes: number; shifts: number }>();
        const add = (siteId: number, minutes: number, n: number) => {
          const key = `${siteId}:${minutes}`;
          const l = lengths.get(key) ?? { siteId, minutes, shifts: 0 };
          l.shifts += n;
          lengths.set(key, l);
        };
        for (const d of days) add(d.siteId, d.minutes, share);
        if (rest) add(ordinary.id, ordinary.shiftMinutes, rest);
        return [
          month,
          {
            shifts,
            minutes: days.reduce((a, d) => a + d.minutes, 0) * share + rest * ordinary.shiftMinutes,
            km: days.reduce((a, d) => a + d.km, 0) * share + rest * ordinary.kmPerShift,
            days,
            lengths: [...lengths.values()].sort((a, b) => order.indexOf(a.siteId) - order.indexOf(b.siteId) || b.shifts - a.shifts),
          },
        ];
      }),
  );
}
