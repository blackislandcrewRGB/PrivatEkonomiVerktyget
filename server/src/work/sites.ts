import { asc, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { SITE_COLORS, workShiftDays, workSites, type WorkSite } from "../db/schema.js";

/**
 * Arbetsobjekt: where the shifts are worked. A shift's length decides the
 * hours in Lön and its distance the km in Pendling, and both belong to the
 * place, so this is the one place they are kept.
 *
 * The ordinary one (made by the migration from the two settings there were)
 * stands for every shift that names no other. That is why it can't be
 * deleted, and why which one it is can't be changed: either would rewrite the
 * months already worked.
 */

export class SiteError extends Error {}

export type SiteColor = (typeof SITE_COLORS)[number];

export interface SiteInput {
  name: string;
  code?: string | null;
  color: SiteColor;
  shiftMinutes: number;
  kmPerShift: number;
}

/** The ordinary one first, then as they were added. */
export function listSites(db: Db): WorkSite[] {
  return db.select().from(workSites).orderBy(desc(workSites.isDefault), asc(workSites.id)).all();
}

export function defaultSite(db: Db): WorkSite {
  return db.select().from(workSites).where(eq(workSites.isDefault, true)).get()!;
}

/** The fields sent, checked; the rest are left out. */
function check(db: Db, patch: Record<string, unknown>, id: number | null): Partial<SiteInput> {
  const out: Partial<SiteInput> = {};
  if (patch.name !== undefined) {
    const name = typeof patch.name === "string" ? patch.name.trim() : "";
    if (!name || name.length > 40) throw new SiteError("Objektet behöver ett namn på högst 40 tecken.");
    const key = name.toLocaleLowerCase("sv");
    if (listSites(db).some((s) => s.id !== id && s.name.toLocaleLowerCase("sv") === key)) throw new SiteError("Det finns redan ett objekt med det namnet.");
    out.name = name;
  }
  if (patch.code !== undefined) {
    const code = typeof patch.code === "string" ? patch.code.trim() : "";
    if (code.length > 20) throw new SiteError("Numret i schemat är högst 20 tecken.");
    if (code && listSites(db).some((s) => s.id !== id && s.code === code)) throw new SiteError("Ett annat objekt har redan det numret i schemat.");
    out.code = code || null;
  }
  if (patch.color !== undefined) {
    if (!SITE_COLORS.includes(patch.color as SiteColor)) throw new SiteError("Ogiltig färg.");
    out.color = patch.color as SiteColor;
  }
  if (patch.shiftMinutes !== undefined) {
    const v = patch.shiftMinutes;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 24 * 60) throw new SiteError("Passtiden ska vara mellan 0:01 och 24:00.");
    out.shiftMinutes = v;
  }
  if (patch.kmPerShift !== undefined) {
    const v = patch.kmPerShift;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 2000) throw new SiteError("Sträckan ska vara 0–2 000 km.");
    out.kmPerShift = v;
  }
  return out;
}

export function addSite(db: Db, input: Record<string, unknown>): WorkSite {
  const v = check(db, input, null);
  if (v.name === undefined || v.color === undefined || v.shiftMinutes === undefined || v.kmPerShift === undefined) {
    throw new SiteError("Objektet behöver namn, färg, passtid och sträcka.");
  }
  return db.insert(workSites).values(v as SiteInput).returning().get();
}

export function updateSite(db: Db, id: number, patch: Record<string, unknown>): WorkSite {
  const site = db.select().from(workSites).where(eq(workSites.id, id)).get();
  if (!site) throw new SiteError("Objektet finns inte.");
  const v = check(db, patch, id);
  if (Object.keys(v).length === 0) return site;
  return db.update(workSites).set(v).where(eq(workSites.id, id)).returning().get();
}

export function deleteSite(db: Db, id: number): void {
  const site = db.select().from(workSites).where(eq(workSites.id, id)).get();
  if (!site) throw new SiteError("Objektet finns inte.");
  if (site.isDefault) throw new SiteError("Det ordinarie objektet går inte att ta bort: passen utan objekt räknas dit.");
  const n = db.select().from(workShiftDays).where(eq(workShiftDays.siteId, id)).all().length;
  if (n > 0) throw new SiteError(`${n} pass ligger på objektet. Flytta dem till ett annat i Pendling & bränsle först.`);
  db.delete(workSites).where(eq(workSites.id, id)).run();
}
