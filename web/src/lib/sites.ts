import type { ShiftDay, SiteColor, WorkSite } from "../api";
import { formatShift } from "./shiftTime";

/** Read as the --v2- variable: Tailwind leaves out a theme colour no class names. */
export const siteColor = (color: SiteColor) => `var(--v2-site-${color})`;

export const km = (v: number) => `${v.toLocaleString("sv-SE", { maximumFractionDigits: 1 })} km`;

/** The days marked, by place and length: the places in their own order, the most common length first. */
export function lengthsOf(days: ShiftDay[], sites: WorkSite[]): { site: WorkSite; minutes: number; shifts: number }[] {
  const out: { site: WorkSite; minutes: number; shifts: number }[] = [];
  for (const site of sites) {
    const own = days.filter((d) => d.siteId === site.id);
    const lengths = [...new Set(own.map((d) => d.minutes))].map((minutes) => ({ site, minutes, shifts: own.filter((d) => d.minutes === minutes).length }));
    out.push(...lengths.sort((a, b) => b.shifts - a.shifts));
  }
  return out;
}

/** '7 × 7:40 + 7 × 8:00 = 109:40'; a single length without the sum said twice. */
export function hoursSum(lengths: { minutes: number; shifts: number }[]): string {
  const total = lengths.reduce((a, l) => a + l.minutes * l.shifts, 0);
  return `${lengths.map((l) => `${l.shifts} × ${formatShift(l.minutes)}`).join(" + ")} = ${formatShift(total)}`;
}
