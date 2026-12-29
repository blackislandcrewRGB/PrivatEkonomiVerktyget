import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { identifyFile, identifyLines } from "../src/files/identify.js";
import type { PdfLine } from "../src/import/pdfText.js";
import { payslips } from "../src/db/schema.js";
import { listConstants } from "../src/salary/salary.js";
import { freshDb } from "./helpers.js";

/**
 * One drop zone for every file: what a file is gets read from its contents,
 * so that it reaches the reader that knows it. All of it is made up here or
 * comes from the invented fixtures.
 */

const line = (...items: string[]): PdfLine => ({ page: 1, y: 0, items: items.map((text, x) => ({ x: x * 200, text })) });
const bytes = (s: string) => new TextEncoder().encode(s);
const PAYSLIP = path.join(import.meta.dirname, "fixtures/payslips/Lonespec_2607.htm");

describe("what a file is", () => {
  it.each([
    ["schedule", [line("Kim Exempel"), line("Arbetstidsschema Version: Verkligt")]],
    ["payslip", [line("Löneart", "Benämning"), line("Lönen insatt på bankkonto")]],
    ["avanza", [line("Kontobesked", "Avanza Bank", "2025-01-01 - 2025-12-31")]],
    ["import", [line("Bank Norwegian"), line("ICA EXEMPEL", "125,00")]],
    ["grocery", [line("Willys Exempelstad"), line("MJÖLK", "15,90")]],
    ["unknown", [line("Kontoutdrag"), ...["01", "02", "03"].map((d) => line(`2026-09-${d}`, "ICA EXEMPEL", "-125,00"))]],
    ["unknown", [line("Hej")]],
    ["import", []],
  ])("a PDF: %s", (kind, lines) => expect(identifyLines(lines as PdfLine[])).toBe(kind));

  it("a payslip as .htm, another bank's table, and what is neither", async () => {
    expect(await identifyFile(fs.readFileSync(PAYSLIP))).toBe("payslip");
    expect(await identifyFile(bytes("Datum;Text;Belopp\n2026-09-01;EXEMPEL;-10,00\n"))).toBe("csv");
    expect(await identifyFile(bytes("Bokföringsdag,Belopp,Kontonummer\n"))).toBe("import");
    expect(await identifyFile(bytes("<html><p>a, b, c</p>\n<p>d, e, f</p></html>"))).toBe("unknown");
    expect(await identifyFile(new Uint8Array([0x89, 0x50, 0, 0, 1]))).toBe("unknown");
    expect(await identifyFile(bytes("%PDF-trasig"))).toBe("unknown");
  });

  it("is asked for at /api/files/identify, in the order sent", async () => {
    const form = new FormData();
    form.append("files", new File(["hej"], "a.txt"));
    form.append("files", new File([fs.readFileSync(PAYSLIP)], "b.htm"));
    const app = createApp(freshDb(), { databasePath: ":memory:" });
    const res = await app.request("/api/files/identify", { method: "POST", body: form });
    expect(await res.json()).toEqual({ kinds: ["unknown", "payslip"] });
    expect((await app.request("/api/files/identify", { method: "POST", body: new FormData() })).status).toBe(400);
  });
});

describe("a payslip looked at before it is saved", () => {
  it("says what it holds and what it changes, and saves nothing", async () => {
    const db = freshDb();
    const app = createApp(db, { databasePath: ":memory:" });
    const send = async (dry: boolean) => {
      const form = new FormData();
      form.append("files", new File([fs.readFileSync(PAYSLIP)], "spec.htm"));
      form.append("files", new File(["hej"], "annat.htm"));
      if (dry) form.append("dryRun", "1");
      return (await app.request("/api/salary/payslips", { method: "POST", body: form })).json() as Promise<{ results: Record<string, unknown>[]; changed: unknown[] }>;
    };
    const seen = await send(true);
    expect(seen.results[0]).toMatchObject({ status: "new", slip: { workMonth: expect.any(String), gross: expect.any(Number) } });
    expect(seen.results[1]).toMatchObject({ status: "error" });
    expect(db.select().from(payslips).all()).toEqual([]);
    expect(listConstants(db)).toEqual([]);
    expect(await send(false)).toEqual(seen);
    expect(db.select().from(payslips).all()).toHaveLength(1);
    expect((await send(true)).results[0].status).toBe("exists");
  });
});
