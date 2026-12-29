import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { ScheduleError, applySchedule, previewSchedule, readSchedule, type ScheduleSites } from "../work/schedule.js";
import { SiteError, addSite, deleteSite, listSites, updateSite } from "../work/sites.js";

const MAX_BYTES = 2 * 1024 * 1024;

/** Arbetsobjekt (/api/work-sites): where the shifts are worked. Shift length in minutes, distance in km both ways. */
export function workSiteRoutes(db: Db) {
  const app = new Hono();
  const guard = async (run: () => unknown) => {
    try {
      return Response.json(await run());
    } catch (e) {
      if (e instanceof SiteError || e instanceof ScheduleError) return Response.json({ error: e.message }, { status: 400 });
      throw e;
    }
  };
  const body = async (c: { req: { json: () => Promise<unknown> } }) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

  /**
   * The work schedule (a PDF). Without `sites`: what it says and what it would
   * change, nothing saved. With `sites` (JSON, a place per number in the
   * schedule): the file is read again and saved.
   */
  app.post("/schedule", async (c) =>
    guard(async () => {
      const b = await c.req.parseBody();
      if (!(b.file instanceof File)) throw new ScheduleError("Ingen fil skickades.");
      if (b.file.size > MAX_BYTES) throw new ScheduleError("Filen är för stor för att vara ett schema.");
      const schedule = await readSchedule(new Uint8Array(await b.file.arrayBuffer()));
      if (typeof b.sites !== "string") return previewSchedule(db, schedule);
      let sites: unknown = null;
      try {
        sites = JSON.parse(b.sites);
      } catch {
        // Refused below.
      }
      if (!sites || typeof sites !== "object") throw new ScheduleError("Objekten saknas.");
      // The months whose hours in Lön are to follow the shifts ("2027-01,2027-02").
      const hoursFor = typeof b.hoursFor === "string" ? b.hoursFor.split(",") : [];
      return applySchedule(db, schedule, sites as ScheduleSites, hoursFor);
    }),
  );

  app.get("/", (c) => c.json(listSites(db)));
  app.post("/", async (c) => guard(async () => addSite(db, await body(c))));
  app.patch("/:id", async (c) => guard(async () => updateSite(db, Number(c.req.param("id")), await body(c))));
  app.delete("/:id", (c) =>
    guard(() => {
      deleteSite(db, Number(c.req.param("id")));
      return { ok: true };
    }),
  );
  return app;
}
