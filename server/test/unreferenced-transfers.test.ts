import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { accounts, transactions } from "../src/db/schema.js";
import { categoryIdByKey } from "../src/db/seed.js";
import { pairUnreferencedTransfers } from "../src/transfers/transfers.js";
import { freshDb } from "./helpers.js";

type Db = ReturnType<typeof freshDb>;
const TEXT = "Överföring via internet";
const accountId = (db: Db, name: string) => db.select().from(accounts).where(eq(accounts.name, name)).get()!.id;

function setup() {
  const db = freshDb({ seeded: true });
  const privat = accountId(db, "Swedbank Privatkonto");
  const espar = accountId(db, "Swedbank e-sparkonto");
  let n = 0;
  /** Brings rows in as a sync does, and pairs. */
  const sync = (...rows: [number, string, number, string?][]) => {
    const ids = rows.map(([account, date, amount, text = TEXT]) =>
      db.insert(transactions).values({ source: "enable_banking", accountId: account, bookingDate: date, descriptionRaw: text, descriptionClean: text, amount, fingerprint: `t${++n}` }).returning().get().id,
    );
    pairUnreferencedTransfers(db, ids, (s) => s.toLowerCase(), "2026-12-30");
    return ids;
  };
  const get = (id: number) => db.select().from(transactions).where(eq(transactions.id, id)).get()!;
  return { db, privat, espar, sync, get };
}

describe("transfers between my accounts without an account number", () => {
  it("the same amount twice in a day pairs one to one, each account synced on its own", () => {
    const { db, privat, espar, sync, get } = setup();
    const into = sync([privat, "2026-12-29", 50_000], [privat, "2026-12-29", 50_000]);
    expect(into.map((id) => get(id).isTransfer)).toEqual([false, false]);
    const from = sync([espar, "2026-12-29", -50_000], [espar, "2026-12-29", -50_000]);
    const all = [...into, ...from].map(get);
    expect(all.every((r) => r.isTransfer && r.categoryId === categoryIdByKey(db, "own_transfer"))).toBe(true);
    expect(into.map((id) => get(id).transferPairId)).toEqual(from.map((id) => get(id).transferPairId));
    expect(new Set(all.map((r) => r.transferPairId)).size).toBe(2);
    expect(get(into[0]).counterAccountId).toBe(espar);
  });

  it("waits while one side is short, and pairs what was left when the rest comes", () => {
    const { privat, espar, sync, get } = setup();
    const into = sync([privat, "2026-12-28", 50_000], [privat, "2026-12-29", 50_000]);
    const [first] = sync([espar, "2026-12-28", -50_000]);
    expect(get(first).isTransfer).toBe(false);
    const [second] = sync([espar, "2026-12-29", -50_000]);
    expect(get(first).transferPairId).toBe(get(into[0]).transferPairId);
    expect(get(second).transferPairId).toBe(get(into[1]).transferPairId);
    expect(get(first).transferPairId).not.toBeNull();
  });

  it("rows left over from an earlier sync pair with the next one that brings anything", () => {
    const { db, privat, espar, sync, get } = setup();
    const ids = [privat, privat, espar, espar].map((account, i) =>
      db.insert(transactions).values({ source: "enable_banking", accountId: account, bookingDate: "2026-12-29", descriptionRaw: TEXT, descriptionClean: TEXT, amount: i < 2 ? 50_000 : -50_000, fingerprint: `old${i}` }).returning().get().id,
    );
    sync([privat, "2026-12-30", -14_100, "EXEMPELBUTIKEN"]);
    expect(ids.map((id) => get(id).isTransfer)).toEqual([true, true, true, true]);
  });

  it("left over rows pair when a sync brings nothing, but not ones older than two weeks", () => {
    const { db, privat, espar, get } = setup();
    const add = (account: number, date: string, amount: number) =>
      db.insert(transactions).values({ source: "enable_banking", accountId: account, bookingDate: date, descriptionRaw: TEXT, descriptionClean: TEXT, amount, fingerprint: `${account}${date}${amount}` }).returning().get().id;
    const late = [add(privat, "2026-12-29", 50_000), add(espar, "2026-12-29", -50_000)];
    const old = [add(privat, "2026-12-01", 50_000), add(espar, "2026-12-01", -50_000)];
    expect(pairUnreferencedTransfers(db, [], (s) => s.toLowerCase(), "2026-12-30")).toBe(1);
    expect(late.map((id) => get(id).isTransfer)).toEqual([true, true]);
    expect(old.map((id) => get(id).isTransfer)).toEqual([false, false]);
  });

  it("another text, or a row of my own hand, isn't turned into a transfer", () => {
    const { db, privat, espar, sync, get } = setup();
    const [a, b] = sync([privat, "2026-12-29", 50_000, "Swish mottagen"], [espar, "2026-12-29", -50_000]);
    expect([get(a).isTransfer, get(b).isTransfer]).toEqual([false, false]);
    db.update(transactions).set({ manuallyEditedAt: "2026-12-29T12:00:00.000Z" }).where(eq(transactions.id, b)).run();
    const [c] = sync([privat, "2026-12-29", 50_000]);
    expect(get(b)).toMatchObject({ isTransfer: false, counterAccountId: privat });
    expect(get(c).isTransfer).toBe(true);
  });
});
