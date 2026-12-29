import { Hono } from "hono";
import { identifyFile } from "../files/identify.js";

const MAX_BYTES = 20 * 1024 * 1024;

/** Filer (/api/files): says what the files sent as `files` are, in the order they came. Nothing is saved. */
export function fileRoutes() {
  const app = new Hono();
  app.post("/identify", async (c) => {
    const body = await c.req.parseBody({ all: true });
    const files = [body.files].flat().filter((f): f is File => f instanceof File);
    if (!files.length) return c.json({ error: "Inga filer skickades." }, 400);
    if (files.some((f) => f.size > MAX_BYTES)) return c.json({ error: "En fil är för stor." }, 413);
    return c.json({ kinds: await Promise.all(files.map(async (f) => identifyFile(new Uint8Array(await f.arrayBuffer())))) });
  });
  return app;
}
