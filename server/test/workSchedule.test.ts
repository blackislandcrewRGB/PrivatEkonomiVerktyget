import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { calibration, getFuelSettings, monthActuals, monthForecast, addPrice, setShiftDay, setShifts, setFuelSettings } from "../src/fuel/fuel.js";
import { deductionYears } from "../src/fuel/deduction.js";
import type { PdfLine } from "../src/import/pdfText.js";
import { listMonths, overtimeByMonth, setMonth, setSalarySettings, weekOvertime } from "../src/salary/salary.js";
import { receivedSchedules } from "../src/salary/schedule.js";
import { setSickDay } from "../src/salary/sick.js";
import { setModules } from "../src/settings.js";
import { applySchedule, parseSchedule, previewSchedule } from "../src/work/schedule.js";
import { workByMonth, workedDays } from "../src/work/shifts.js";
import { addSite, defaultSite, deleteSite, listSites } from "../src/work/sites.js";
import { freshDb, textPdf } from "./helpers.js";

/**
 * The work schedule read in, and what the shifts' places do to the hours, the
 * km and the travel deduction. The schedule is made up here, in the shape the
 * employer's PDF has: Kim works at 5550 (8:00) and 5551 (7:40).
 */

const COLUMN = (days: number[]) => Array.from({ length: 31 }, (_, i) => (days.includes(i + 1) ? String((i + 1) % 10) : ".")).join("");
const line = (...items: string[]): PdfLine => ({ page: 1, y: 0, items: items.map((text, x) => ({ x, text })) });
const FIRST = [2, 5, 9, 10];
const SECOND = [16, 17, 20];
/** 4 × 8:00 + 3 × 7:40 = 55:00. */
const schedule = (over: { first?: string; second?: PdfLine; total?: string } = {}): PdfLine[] => [
  line("Kim Exempel"),
  line("Arbetstidsschema Version: Verkligt"),
  line("Anst. nr: 12345", "Namn: Kim Exempel", "Period", "ÅR/MM"),
  line("Från", "2703"),
  line("ÅR/MÅN", "KST", "PENR 1234567890123456789012345678901 TYP", "PASSTID", "BTID", "RAST", "MÅN-TID"),
  line("2703", `1001 5550 ${over.first ?? COLUMN(FIRST)}`, "0700-1500 08:00", "00:00"),
  over.second ?? line(`1001 5551 ${COLUMN(SECOND)}`, "0800-1540 07:40", "00:00"),
  line("55:00"),
  line(`TOTAL ARBETSTID FÖR PERIODEN: ${over.total ?? "55:00"} TIMMAR`),
  line("SKAPAD AV: Kim Exempel"),
];
const day = (d: number) => `2027-03-${String(d).padStart(2, "0")}`;
const NEW = { name: "Lagret", color: "purple", kmPerShift: 30 };

describe("reading the schedule", () => {
  it("gives each shift its date, place and length", () => {
    const s = parseSchedule(schedule());
    expect(s.minutes).toBe(55 * 60);
    expect(s.months).toHaveLength(1);
    expect(s.months[0].shifts).toEqual([...FIRST.map((d) => ({ date: day(d), code: "5550", minutes: 480 })), ...SECOND.map((d) => ({ date: day(d), code: "5551", minutes: 460 }))]);
  });

  it.each([
    ["another file", [line("Faktura")], /inget arbetstidsschema/],
    ["a total that differs", schedule({ total: "56:00" }), /Passen blir 55:00 timmar men schemat säger 56:00/],
    ["a digit on another day's place", schedule({ first: COLUMN(FIRST).replace("2", "3") }), /Dagarna/],
    ["a row it can't read", schedule({ second: line("1001 5551 halva dagar", "0800-1540 07:40") }), /En rad/],
    ["two shifts on a day", schedule({ second: line(`1001 5551 ${COLUMN([9, 17, 20])}`, "0800-1540 07:40") }), /två pass samma dag/],
    ["no total", schedule().filter((l) => !l.items[0].text.startsWith("TOTAL")), /totala arbetstiden/],
  ])("refuses %s", (_, lines, message) => expect(() => parseSchedule(lines as PdfLine[])).toThrow(message));

  it("refuses a day the month doesn't have", () => {
    const lines = schedule({ first: COLUMN([2, 5, 9, 31]) }).map((l) => ({ ...l, items: l.items.map((i) => (i.text === "2703" ? { ...i, text: "2704" } : i)) }));
    expect(() => parseSchedule(lines)).toThrow(/Dagarna/);
  });

  it("never lets a name into what it returns", () => {
    expect(JSON.stringify(parseSchedule(schedule()))).not.toMatch(/Kim|12345/);
  });
});

describe("saving the schedule", () => {
  it("lets the hours in Lön follow the shifts for the months asked for, and says what is there now", () => {
    const db = freshDb();
    const s = parseSchedule(schedule());
    expect(previewSchedule(db, s).months[0].salary).toBeNull();
    setModules(db, { salary: true });
    expect(previewSchedule(db, s).months[0].salary).toEqual({ mode: "none", hours: 0 });
    setMonth(db, "2027-03", { hours: 60, vacationHours: 8, obHours: { "150": 3 } });
    expect(previewSchedule(db, s).months[0].salary).toEqual({ mode: "manual", hours: 60 });
    applySchedule(db, s, { "5550": 1, "5551": NEW });
    expect(listMonths(db)[0]).toMatchObject({ hoursMode: "manual", effectiveHours: 60 });
    const places = Object.fromEntries(listSites(db).map((x) => [x.code!, x.id]));
    applySchedule(db, s, places, ["2027-03"]);
    // The vacation and the OB typed in stay: 55 + 8.
    expect(listMonths(db)[0]).toMatchObject({ hoursMode: "shifts", effectiveHours: 63, vacationHours: 8, obHours: { "150": 3 } });
  });

  it("adds the month to Lön when it isn't there", () => {
    const db = freshDb();
    applySchedule(db, parseSchedule(schedule()), { "5550": 1, "5551": NEW }, ["2027-03", "2027-05"]);
    expect(listMonths(db).map((m) => [m.month, m.effectiveHours])).toEqual([["2027-03", 55]]);
  });

  it("guesses the place whose shift is as long, and says what changes", () => {
    const db = freshDb();
    setShiftDay(db, day(2), true);
    setShiftDay(db, day(3), true);
    const p = previewSchedule(db, parseSchedule(schedule()));
    expect(p.codes).toEqual([
      { code: "5550", shifts: 4, minutes: 480, siteId: null, suggested: defaultSite(db).id },
      { code: "5551", shifts: 3, minutes: 460, siteId: null, suggested: null },
    ]);
    expect(p.months[0]).toMatchObject({ month: "2027-03", shifts: 7, minutes: 3300, removed: [day(3)], added: [5, 9, 10, 16, 17, 20].map(day), sick: [] });
    // Nothing saved by looking.
    expect(workedDays(db, "2027-03")).toHaveLength(2);
    expect(listSites(db)).toHaveLength(1);
  });

  it("replaces the month's days, makes the new place, and knows both the next time", () => {
    const db = freshDb();
    setShiftDay(db, day(3), true);
    applySchedule(db, parseSchedule(schedule()), { "5550": defaultSite(db).id, "5551": NEW });
    expect(listSites(db)).toMatchObject([{ name: "Ordinarie", code: "5550" }, { name: "Lagret", code: "5551", shiftMinutes: 460, kmPerShift: 30 }]);
    expect(workedDays(db, "2027-03").map((d) => d.date)).toEqual([...FIRST, ...SECOND].map(day));
    const work = workByMonth(db).get("2027-03")!;
    expect(work).toMatchObject({ shifts: 7, minutes: 3300, km: 4 * 40 + 3 * 30 });
    expect(work.lengths).toEqual([
      { siteId: 1, minutes: 480, shifts: 4 },
      { siteId: 2, minutes: 460, shifts: 3 },
    ]);
    expect(receivedSchedules(db)).toEqual(["2027-03"]);
    expect(previewSchedule(db, parseSchedule(schedule())).codes.map((c) => c.siteId)).toEqual([1, 2]);
    // A place with shifts stays.
    expect(() => deleteSite(db, 2)).toThrow(/3 pass/);
  });

  it("leaves a whole sick day unmarked: its hours come from Lön › Sjuk", () => {
    const db = freshDb();
    setSickDay(db, day(17), 7.67);
    setSickDay(db, day(5), 3);
    const s = parseSchedule(schedule());
    expect(previewSchedule(db, s).months[0].sick).toEqual([day(17)]);
    applySchedule(db, s, { "5550": 1, "5551": NEW });
    expect(workedDays(db, "2027-03").map((d) => d.date)).toEqual([2, 5, 9, 10, 16, 20].map(day));
  });

  it("saves nothing when a place is missing or the same for both", () => {
    const db = freshDb();
    const s = parseSchedule(schedule());
    setShiftDay(db, day(3), true);
    expect(() => applySchedule(db, s, { "5550": 1 })).toThrow(/5551/);
    expect(() => applySchedule(db, s, { "5550": 1, "5551": 1 })).toThrow(/samma objekt/);
    expect(() => applySchedule(db, s, { "5550": 1, "5551": { ...NEW, name: "Ordinarie" } })).toThrow(/redan/);
    expect(workedDays(db).map((d) => d.date)).toEqual([day(3)]);
    expect(listSites(db)).toMatchObject([{ code: null }]);
  });

  it("over the API: looked at first, then saved with the hours in Lön for the months named", async () => {
    const db = freshDb();
    setModules(db, { salary: true, commute: true });
    const app = createApp(db, { databasePath: ":memory:" });
    const send = async (fields: Record<string, string> = {}) => {
      const form = new FormData();
      form.append("file", new File([new Uint8Array(textPdf(schedule().map((l) => l.items.map((i) => i.text))))], "schema.pdf"));
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      const res = await app.request("/api/work-sites/schedule", { method: "POST", body: form });
      expect(res.status).toBe(200);
      return res.json();
    };
    expect(await send()).toMatchObject({ minutes: 3300, months: [{ month: "2027-03", shifts: 7 }] });
    expect(listMonths(db)).toEqual([]);
    expect(await send({ sites: JSON.stringify({ "5550": 1, "5551": NEW }), hoursFor: "2027-03" })).toEqual({ months: ["2027-03"], shifts: 7 });
    expect(listMonths(db)).toMatchObject([{ month: "2027-03", hoursMode: "shifts", effectiveHours: 55 }]);
  });

  it("over the API a file that is no PDF is refused in words", async () => {
    const app = createApp(freshDb(), { databasePath: ":memory:" });
    const form = new FormData();
    form.append("file", new File(["hej"], "schema.pdf"));
    const res = await app.request("/api/work-sites/schedule", { method: "POST", body: form });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/PDF/);
  });
});

describe("shifts at two places", () => {
  const both = () => {
    const db = freshDb({ seeded: true });
    applySchedule(db, parseSchedule(schedule()), { "5550": 1, "5551": NEW });
    return db;
  };

  it("Lön counts each shift at its own length", () => {
    const db = both();
    setMonth(db, "2027-03", { hours: 0, hoursMode: "shifts" });
    expect(listMonths(db)[0]).toMatchObject({ shifts: 7, hoursFromShifts: 55, effectiveHours: 55, slip: null });
    // One shift that ran long.
    setShiftDay(db, day(20), true, { siteId: 2, minutes: 520 });
    expect(listMonths(db)[0].effectiveHours).toBe(56);
  });

  it("the overtime limits hold for each shift and week as it was", () => {
    const db = both();
    setSalarySettings(db, { shiftLimit: 7.75, weekLimit: null });
    // Only the four of 8:00 are over, a quarter each.
    expect(overtimeByMonth(db)["2027-03"].hours).toBe(1);
    setSalarySettings(db, { shiftLimit: null, weekLimit: 20 });
    // 8–14 March: 16 h; 15–21 March: 23 h.
    expect(overtimeByMonth(db)["2027-03"]).toMatchObject({ hours: 3, weeks: [{ from: "2027-03-15", shifts: 3, hours: 23, over: 3 }] });
  });

  it("Pendling drives each place's own way", () => {
    const db = both();
    setFuelSettings(db, { otherKmPerMonth: 100, baseConsumption: 5, useCalibrated: false });
    addPrice(db, "2027-03-01", 2000);
    expect(monthActuals(db, "2027-03", "2027-03")[0]).toMatchObject({ shifts: 7, km: 350 });
    const f = monthForecast(db, "2027-03", day(1)).forecast!;
    expect(f).toMatchObject({ km: 350, expectedFuel: 35_000 });
    // A shift costs what the month's average one does: 250 km / 7.
    expect(f.perShift).toBe(Math.round(((250 / 7) * 5 * 2000) / 100));
    // April has none yet and borrows March's, places and all.
    expect(monthForecast(db, "2027-04", day(1), workByMonth(db).get("2027-03")).forecast).toMatchObject({ shifts: 7, km: 350 });
    expect(calibration(db, day(1))).toBeNull();
    expect(getFuelSettings(db).kmPerShift).toBe(40);
  });

  it("the travel deduction adds up each place's mil", () => {
    const y = deductionYears(both(), "2027-04-01");
    expect(y.years[0]).toMatchObject({ year: "2027", shifts: 7, mil: 25, gross: 62_500, months: [{ month: "2027-03", mil: 25, sites: [{ siteId: 1, shifts: 4 }, { siteId: 2, shifts: 3 }] }] });
    expect(y.years[0].sites).toEqual([
      { siteId: 1, name: "Ordinarie", shifts: 4, milPerShift: 4 },
      { siteId: 2, name: "Lagret", shifts: 3, milPerShift: 3 },
    ]);
    expect(y.sites.map((s) => s.oneWayKm)).toEqual([20, 15]);
  });

  it("a number of shifts typed over the days marked is what counts", () => {
    const db = both();
    setShifts(db, "2027-03", 9);
    // The two without a day are at the ordinary place.
    expect(workByMonth(db).get("2027-03")).toMatchObject({ shifts: 9, minutes: 3300 + 960, km: 250 + 80 });
    addSite(db, { name: "Kontoret", color: "teal", shiftMinutes: 300, kmPerShift: 10 });
    setShifts(db, "2027-04", 10);
    expect(workByMonth(db).get("2027-04")).toMatchObject({ minutes: 4800, km: 400 });
  });
});

describe("what the rounding and the sick days mustn't lose", () => {
  const month = (db: ReturnType<typeof freshDb>, m: string) => {
    setMonth(db, m, { hoursMode: "shifts", hours: 0 });
    return listMonths(db).find((x) => x.month === m)!;
  };

  it("a whole sick day of 7:20 is 7,33 hours, and still a whole day", () => {
    const db = freshDb({ seeded: true });
    setSalarySettings(db, { shiftHours: 440 / 60 });
    setShifts(db, "2027-03", 10);
    setSickDay(db, day(4), 440 / 60);
    expect(month(db, "2027-03").effectiveHours).toBe(80.66);
  });

  it("a month sick throughout at the place with the shorter shifts has its sick hours", () => {
    const db = freshDb({ seeded: true });
    for (const d of [...FIRST, ...SECOND]) setSickDay(db, day(d), 460 / 60);
    // At 5550 a shift is longer than that, so only 5551's days are whole ones.
    for (const d of FIRST) setSickDay(db, day(d), 8);
    applySchedule(db, parseSchedule(schedule()), { "5550": defaultSite(db).id, "5551": NEW });
    const m = month(db, "2027-03");
    expect(m.shifts).toBe(0);
    expect(m.effectiveHours).toBe(4 * 8 + 3 * 7.67);
  });

  it("a day marked by hand with another length is shown before the schedule takes it", () => {
    const db = freshDb();
    applySchedule(db, parseSchedule(schedule()), { "5550": defaultSite(db).id, "5551": NEW });
    expect(previewSchedule(db, parseSchedule(schedule())).months[0].changed).toEqual([]);
    setShiftDay(db, day(16), true, { siteId: listSites(db)[1].id, minutes: 600 });
    setShiftDay(db, day(17), true, { siteId: defaultSite(db).id, minutes: 460 });
    expect(previewSchedule(db, parseSchedule(schedule())).months[0]).toMatchObject({
      added: [],
      removed: [],
      changed: [
        { date: day(16), from: 600, to: 460 },
        { date: day(17), from: 460, to: 460 },
      ],
    });
  });

  it("a distance with decimals keeps them in the deduction, and the weeks' overtime is rounded once", () => {
    const db = freshDb({ seeded: true });
    setFuelSettings(db, { kmPerShift: 31.25 });
    for (const m of ["2027-01", "2027-02", "2027-03"]) setShifts(db, m, 3);
    expect(deductionYears(db, "2027-03-31").years[0].gross).toBe(Math.round(9 * 3.125 * 2500));
    const days = [1, 8, 15].flatMap((d) => [0, 1, 2, 3].map((i) => ({ date: day(d + i), minutes: 610 })));
    expect(weekOvertime(days, "2027-03", { shiftLimit: null, weekLimit: 40 }).hours).toBe(2);
  });
});
