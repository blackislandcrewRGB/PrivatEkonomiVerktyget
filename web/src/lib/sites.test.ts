import { describe, expect, it } from "vitest";
import type { WorkSite } from "../api";
import { hoursSum, lengthsOf } from "./sites";

const SITES: WorkSite[] = [
  { id: 1, name: "Kontoret", code: null, color: "blue", shiftMinutes: 480, kmPerShift: 40, isDefault: true },
  { id: 2, name: "Lagret", code: null, color: "purple", shiftMinutes: 460, kmPerShift: 30, isDefault: false },
];
const day = (d: string, siteId: number, minutes: number) => ({ date: `2027-03-${d}`, siteId, minutes, km: 0 });

describe("a month's shifts by place", () => {
  it("groups by place and length, and adds up in hours and minutes", () => {
    const lengths = lengthsOf([day("01", 2, 460), day("02", 1, 300), day("03", 1, 480), day("04", 1, 480), day("05", 2, 460)], SITES);
    expect(lengths.map((l) => [l.site.name, l.shifts, l.minutes])).toEqual([
      ["Kontoret", 2, 480],
      ["Kontoret", 1, 300],
      ["Lagret", 2, 460],
    ]);
    expect(hoursSum(lengths)).toBe("2 × 8:00 + 1 × 5:00 + 2 × 7:40 = 36:20");
  });
});
