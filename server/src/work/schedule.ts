import type { Db } from "../db/client.js";
import { salaryMonths, workShiftDays } from "../db/schema.js";
import { getModules } from "../settings.js";
import { daysInMonth } from "../overview/dates.js";
import { setShiftDay, setShifts } from "../fuel/fuel.js";
import { extractPdfLines, type PdfLine } from "../import/pdfText.js";
import { setScheduleReceived } from "../salary/schedule.js";
import { listSickDays } from "../salary/sick.js";
import { addSite, listSites, updateSite } from "./sites.js";
import { workedDays } from "./shifts.js";
import { eq, like } from "drizzle-orm";

/**
 * The employer's work schedule ('Arbetstidsschema', a text PDF): a row per
 * place and shift, with a column of 31 characters where a day worked has the
 * last digit of its date and a day off a dot, then the shift's times and
 * length:
 *
 *   2703 1001 5550 .2..5.............9............ 0700-1500 08:00
 *        1001 5551 .......8.0..................... 0800-1540 07:40
 *   TOTAL ARBETSTID FÖR PERIODEN: 39:20 TIMMAR
 *
 * All or nothing: every digit must sit on its own date, and the shifts must
 * add up to the schedule's own total. Never read: the name, the address and
 * the employee number. The file isn't kept.
 */

export class ScheduleError extends Error {}

export interface ScheduleShift {
  date: string;
  /** The place's number in the schedule. */
  code: string;
  minutes: number;
}

export interface Schedule {
  months: { month: string; minutes: number; shifts: ScheduleShift[] }[];
  minutes: number;
}

const ROW = /^(?:(\d{4}) )?(\S+) (\S+) ([.\d]{28,31})(?: \S+)?? (\d{4})-(\d{4}) (\d{1,2}):(\d{2})(?: .*)?$/;
/** A row's times, whatever is around them: one that ROW can't read is an error, not a row left out. */
const TIMES = /\b\d{4}-\d{4} \d{1,2}:\d{2}\b/;
const TOTAL = /^TOTAL ARBETSTID F.R PERIODEN: ?(\d+):(\d{2})/i;
const clock = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

const textOf = (lines: PdfLine[]) => lines.map((l) => l.items.map((i) => i.text).join(" ").replace(/\s+/g, " ").trim());
export const looksLikeSchedule = (lines: PdfLine[]) => textOf(lines).some((t) => /^Arbetstidsschema/i.test(t));

export function parseSchedule(lines: PdfLine[]): Schedule {
  const text = textOf(lines);
  if (!looksLikeSchedule(lines)) throw new ScheduleError("Filen är inget arbetstidsschema som verktyget kan läsa.");

  const shifts: ScheduleShift[] = [];
  let month: string | null = null;
  let total: number | null = null;
  for (const t of text) {
    const sum = TOTAL.exec(t);
    if (sum) total = Number(sum[1]) * 60 + Number(sum[2]);
    if (!TIMES.test(t)) continue;
    const row = ROW.exec(t);
    if (!row) throw new ScheduleError("En rad i schemat går inte att läsa. Inget är sparat.");
    // The month is only on its first row.
    if (row[1]) month = `20${row[1].slice(0, 2)}-${row[1].slice(2)}`;
    if (!month || !/-(0[1-9]|1[0-2])$/.test(month)) throw new ScheduleError("Schemat säger inte vilken månad raderna gäller.");
    const last = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5)));
    const minutes = Number(row[7]) * 60 + Number(row[8]);
    [...row[4]].forEach((c, i) => {
      if (c === ".") return;
      const day = i + 1;
      if (Number(c) !== day % 10 || day > last) throw new ScheduleError("Dagarna i schemat går inte att läsa säkert. Inget är sparat.");
      shifts.push({ date: `${month}-${String(day).padStart(2, "0")}`, code: row[3], minutes });
    });
  }
  if (shifts.length === 0) throw new ScheduleError("Schemat har inga pass.");
  if (total === null) throw new ScheduleError("Schemat saknar raden med den totala arbetstiden, så passen går inte att kontrollera.");
  const minutes = shifts.reduce((a, s) => a + s.minutes, 0);
  if (minutes !== total) throw new ScheduleError(`Passen blir ${clock(minutes)} timmar men schemat säger ${clock(total)}. Inget är sparat.`);
  shifts.sort((a, b) => a.date.localeCompare(b.date));
  if (shifts.some((s, i) => shifts[i + 1]?.date === s.date)) throw new ScheduleError("Schemat har två pass samma dag. Det kan verktyget inte räkna på än.");

  const months = [...new Set(shifts.map((s) => s.date.slice(0, 7)))].map((m) => {
    const own = shifts.filter((s) => s.date.startsWith(m));
    return { month: m, minutes: own.reduce((a, s) => a + s.minutes, 0), shifts: own };
  });
  return { months, minutes };
}

export async function readSchedule(bytes: Uint8Array): Promise<Schedule> {
  let lines: PdfLine[];
  try {
    lines = await extractPdfLines(bytes);
  } catch {
    throw new ScheduleError("Filen går inte att läsa som PDF.");
  }
  return parseSchedule(lines);
}

export interface SchedulePreview {
  minutes: number;
  months: {
    month: string;
    shifts: number;
    minutes: number;
    days: ScheduleShift[];
    /** Days marked now that the schedule doesn't have: they are unmarked. */
    removed: string[];
    /** Days the schedule has that aren't marked now. */
    added: string[];
    /** Days marked already whose place or length becomes the schedule's. */
    changed: { date: string; from: number; to: number }[];
    /** Whole days entered as sick under Lön: not driven, so left unmarked. */
    sick: string[];
    /** What Lön has for the month: nothing, hours typed in, or the shifts' already. Null with Lön switched off. */
    salary: { mode: "none" | "manual" | "shifts"; hours: number } | null;
  }[];
  /** The schedule's places: the one known by that number, else a guess (the only one without a number whose shift is as long). */
  codes: { code: string; shifts: number; minutes: number; siteId: number | null; suggested: number | null }[];
}

/** Sick for (nearly) the whole shift: its hours come from Lön › Sjuk, and nothing was driven. */
const sickDates = (db: Db, shifts: ScheduleShift[]) => {
  const sick = new Map(listSickDays(db).map((d) => [d.date, d.hours * 60]));
  return new Set(shifts.filter((s) => (sick.get(s.date) ?? 0) >= s.minutes - 1).map((s) => s.date));
};

function salaryOf(db: Db, month: string): SchedulePreview["months"][number]["salary"] {
  if (!getModules(db).salary) return null;
  const row = db.select().from(salaryMonths).where(eq(salaryMonths.month, month)).get();
  return { mode: row?.hoursMode ?? "none", hours: row?.hours ?? 0 };
}

export function previewSchedule(db: Db, schedule: Schedule): SchedulePreview {
  const sites = listSites(db);
  const all = schedule.months.flatMap((m) => m.shifts);
  const codes = [...new Set(all.map((s) => s.code))].map((code) => {
    const own = all.filter((s) => s.code === code);
    const minutes = usualLength(own);
    const known = sites.find((s) => s.code === code) ?? sites.find((s) => s.code === null && s.name === code);
    const alike = sites.filter((s) => s.code === null && s.shiftMinutes === minutes);
    return { code, shifts: own.length, minutes, siteId: known?.id ?? null, suggested: known?.id ?? (alike.length === 1 ? alike[0].id : null) };
  });
  return {
    minutes: schedule.minutes,
    codes,
    months: schedule.months.map((m) => {
      const now = new Map(workedDays(db, m.month).map((d) => [d.date, d]));
      const marked = [...now.keys()];
      const sick = sickDates(db, m.shifts);
      const dates = m.shifts.map((s) => s.date).filter((d) => !sick.has(d));
      return {
        month: m.month,
        shifts: m.shifts.length,
        minutes: m.minutes,
        days: m.shifts,
        removed: marked.filter((d) => !dates.includes(d)),
        added: dates.filter((d) => !marked.includes(d)),
        changed: m.shifts.flatMap((s) => {
          const day = sick.has(s.date) ? undefined : now.get(s.date);
          if (!day || (day.minutes === s.minutes && day.siteId === codes.find((c) => c.code === s.code)!.suggested)) return [];
          return [{ date: s.date, from: day.minutes, to: s.minutes }];
        }),
        sick: [...sick],
        salary: salaryOf(db, m.month),
      };
    }),
  };
}

/** The length most of the shifts have. */
function usualLength(shifts: ScheduleShift[]): number {
  const n = new Map<number, number>();
  for (const s of shifts) n.set(s.minutes, (n.get(s.minutes) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0][0];
}

/** Each of the schedule's places: one there is (its id), or a new one's name, colour and distance. */
export type ScheduleSites = Record<string, number | { name: string; color: string; kmPerShift: number }>;

/**
 * Saves the schedule: each month's days become the schedule's, every shift
 * with its place and length, and the month's schedule is ticked off as
 * received. The places are remembered by their number until next time. The
 * months in `hoursFor` take their hours in Lön from the shifts from now on;
 * whatever else is entered there (vacation, OB) stays.
 */
export function applySchedule(db: Db, schedule: Schedule, where: ScheduleSites, hoursFor: string[] = []): { months: string[]; shifts: number } {
  return db.transaction((txn) => {
    const tx = txn as unknown as Db;
    const all = schedule.months.flatMap((m) => m.shifts);
    const ids = new Map<string, number>();
    for (const code of new Set(all.map((s) => s.code))) {
      const w = Object.hasOwn(where, code) ? where[code] : undefined;
      if (typeof w === "number") {
        const site = listSites(tx).find((s) => s.id === w);
        if (!site) throw new ScheduleError("Objektet finns inte.");
        if ([...ids.values()].includes(w)) throw new ScheduleError("Två av schemats objekt kan inte vara samma objekt här.");
        if (site.code !== code) updateSite(tx, w, { code });
        ids.set(code, w);
      } else if (w && typeof w === "object") {
        ids.set(code, addSite(tx, { ...w, code, shiftMinutes: usualLength(all.filter((s) => s.code === code)) }).id);
      } else throw new ScheduleError(`Välj vilket objekt ${code} är.`);
    }
    for (const m of schedule.months) {
      const sick = sickDates(tx, m.shifts);
      tx.delete(workShiftDays).where(like(workShiftDays.date, `${m.month}-%`)).run();
      // A month off sick throughout has none left to mark.
      setShifts(tx, m.month, 0);
      for (const s of m.shifts) if (!sick.has(s.date)) setShiftDay(tx, s.date, true, { siteId: ids.get(s.code)!, minutes: s.minutes });
      setScheduleReceived(tx, m.month, true);
      if (hoursFor.includes(m.month)) {
        const hoursMode = "shifts" as const;
        const updatedAt = new Date().toISOString();
        tx.insert(salaryMonths)
          .values({ month: m.month, hours: Math.round((m.minutes / 60) * 100) / 100, hoursMode, updatedAt })
          .onConflictDoUpdate({ target: salaryMonths.month, set: { hoursMode, updatedAt } })
          .run();
      }
    }
    return { months: schedule.months.map((m) => m.month), shifts: all.length };
  });
}
