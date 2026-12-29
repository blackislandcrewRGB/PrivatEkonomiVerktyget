import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { getFuelSettings, setFuelSettings } from "../src/fuel/fuel.js";
import { getSalarySettings, setSalarySettings } from "../src/salary/salary.js";
import { getSetting } from "../src/settings.js";
import { addSite, defaultSite, deleteSite, listSites, updateSite } from "../src/work/sites.js";
import { freshDb } from "./helpers.js";

/**
 * Arbetsobjekt. The shift length and the distance had a setting each; now
 * they belong to the place, and what matters is that they are kept once and
 * that the months already reckoned come out the same.
 */

const OTHER = { name: "Lagret", color: "purple", shiftMinutes: 460, kmPerShift: 31.5 };

describe("the migration", () => {
  const sql = fs.readFileSync(path.join(config.migrationsDir, "0064_work_sites.sql"), "utf8");
  const migrated = (settings: Record<string, unknown>) => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE settings (key text primary key, value text); CREATE TABLE work_shift_days (date text primary key)");
    for (const [k, v] of Object.entries(settings)) db.prepare("INSERT INTO settings VALUES (?, ?)").run(k, JSON.stringify(v));
    for (const s of sql.split("--> statement-breakpoint")) db.exec(s);
    return db.prepare("SELECT name, shift_minutes, km_per_shift, is_default FROM work_sites").all();
  };

  it("makes the ordinary place from the two settings there were", () => {
    expect(migrated({ salary_settings: { shiftHours: 11.25 }, fuel_settings: { kmPerShift: 60.5 } })).toEqual([{ name: "Ordinarie", shift_minutes: 675, km_per_shift: 60.5, is_default: 1 }]);
  });

  it("falls back to the settings' defaults, also when only other keys are stored", () => {
    const expected = [{ name: "Ordinarie", shift_minutes: 480, km_per_shift: 40, is_default: 1 }];
    expect(migrated({})).toEqual(expected);
    expect(migrated({ salary_settings: { lagMonths: 1 }, fuel_settings: { otherKmPerMonth: 100 } })).toEqual(expected);
  });
});

describe("one place for the shift length and the distance", () => {
  it("Lön and Pendling read the ordinary place's", () => {
    const db = freshDb();
    expect(getSalarySettings(db).shiftHours).toBe(8);
    expect(getFuelSettings(db).kmPerShift).toBe(40);
    updateSite(db, defaultSite(db).id, { shiftMinutes: 460, kmPerShift: 31.5 });
    expect(getSalarySettings(db).shiftHours).toBeCloseTo(7.66667, 5);
    expect(getFuelSettings(db).kmPerShift).toBe(31.5);
  });

  it("the old settings write to it, and keep no copy of their own", () => {
    const db = freshDb();
    setFuelSettings(db, { kmPerShift: 60, otherKmPerMonth: 250 });
    setSalarySettings(db, { shiftHours: 11 });
    expect(defaultSite(db)).toMatchObject({ kmPerShift: 60, shiftMinutes: 660 });
    expect(getSetting(db, "fuel_settings", {})).not.toHaveProperty("kmPerShift");
    expect(getSetting(db, "salary_settings", {})).not.toHaveProperty("shiftHours");
    // Changing something else leaves the place alone.
    updateSite(db, defaultSite(db).id, { shiftMinutes: 460 });
    setSalarySettings(db, { payDay: 24 });
    expect(defaultSite(db).shiftMinutes).toBe(460);
  });

  it("another place changes nothing for the shifts there are", () => {
    const db = freshDb();
    addSite(db, OTHER);
    expect(getSalarySettings(db).shiftHours).toBe(8);
    expect(getFuelSettings(db).kmPerShift).toBe(40);
  });
});

describe("the places", () => {
  it("lists the ordinary one first, and keeps 7:40 and 31,5 km as they are", () => {
    const db = freshDb();
    addSite(db, OTHER);
    expect(listSites(db).map((s) => s.name)).toEqual(["Ordinarie", "Lagret"]);
    expect(listSites(db)[1]).toMatchObject({ shiftMinutes: 460, kmPerShift: 31.5, color: "purple", isDefault: false });
  });

  it("the ordinary one can be renamed but not deleted", () => {
    const db = freshDb();
    const { id } = defaultSite(db);
    expect(updateSite(db, id, { name: " Kontoret " }).name).toBe("Kontoret");
    expect(() => deleteSite(db, id)).toThrow(/ordinarie/);
    const other = addSite(db, OTHER);
    deleteSite(db, other.id);
    expect(listSites(db)).toHaveLength(1);
  });

  it("which one is the ordinary can't be sent along", () => {
    const db = freshDb();
    const other = addSite(db, { ...OTHER, isDefault: true });
    expect(updateSite(db, other.id, { isDefault: true }).isDefault).toBe(false);
  });

  it.each([
    [{ name: "  " }, /namn/],
    [{ name: "ordinarie" }, /redan/],
    [{ color: "red" }, /färg/],
    [{ shiftMinutes: 0 }, /Passtiden/],
    [{ shiftMinutes: 7.4 }, /Passtiden/],
    [{ shiftMinutes: 1441 }, /Passtiden/],
    [{ kmPerShift: -1 }, /Sträckan/],
  ])("refuses %j", (over, message) => {
    const db = freshDb();
    expect(() => addSite(db, { ...OTHER, ...over })).toThrow(message);
    expect(listSites(db)).toHaveLength(1);
  });

  it("over the API, with the reason when it is refused", async () => {
    const db = freshDb();
    const app = createApp(db, { databasePath: ":memory:" });
    const send = (method: string, url: string, body?: unknown) =>
      app.request(`/api/work-sites${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "Content-Type": "application/json" } });
    const made = (await (await send("POST", "", OTHER)).json()) as { id: number };
    expect(await (await send("PATCH", `/${made.id}`, { kmPerShift: 32 })).json()).toMatchObject({ name: "Lagret", kmPerShift: 32 });
    expect(await (await app.request("/api/work-sites")).json()).toHaveLength(2);
    const refused = await send("DELETE", `/${defaultSite(db).id}`);
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toMatch(/ordinarie/);
    expect((await send("DELETE", `/${made.id}`)).status).toBe(200);
    expect((await send("PATCH", `/${made.id}`, { kmPerShift: 1 })).status).toBe(400);
  });
});
