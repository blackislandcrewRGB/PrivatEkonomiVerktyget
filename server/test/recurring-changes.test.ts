import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { accounts, recurringExpenseMarks, recurringExpenses, transactions } from "../src/db/schema.js";
import { linkRecurring } from "../src/recurring/link.js";
import { latestChargeCheck } from "../src/recurring/amounts.js";
import { accountFor, activeIn, periodMonth } from "../src/recurring/changes.js";
import { nextOccurrence } from "../src/recurring/schedule.js";
import { expenseOccurrences } from "../src/overview/overview.js";
import { todayLocal } from "../src/overview/dates.js";
import { setSettlementStart } from "../src/settings.js";
import { sharedMonth } from "../src/shared/settlement.js";
import { findings } from "../src/watch/watch.js";
import { createApp } from "../src/app.js";
import { freshDb } from "./helpers.js";

type Db = ReturnType<typeof freshDb>;
const acc = (db: Db, name: string) => db.select().from(accounts).where(eq(accounts.name, name)).get()!.id;
const MASTERCARD = "Swedbank Mastercard Guld";
const NORWEGIAN = "Bank Norwegian";

let seq = 0;
function charge(db: Db, account: string, date: string, amount: number, desc: string) {
  return db
    .insert(transactions)
    .values({
      source: account === NORWEGIAN ? "norwegian" : "mastercard",
      accountId: acc(db, account),
      bookingDate: date,
      transactionDate: date,
      descriptionRaw: desc,
      descriptionClean: desc,
      counterparty: desc,
      amount,
      fingerprint: `c${++seq}`,
    })
    .returning()
    .get().id;
}

const patch = (db: Db, id: number, body: object) =>
  createApp(db, { databasePath: ":memory:" }).request(`/api/recurring-expenses/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
const linkedTo = (db: Db, id: number) =>
  db
    .select({ date: transactions.bookingDate, accountId: transactions.accountId })
    .from(transactions)
    .where(eq(transactions.recurringExpenseId, id))
    .all()
    .map((t) => t.date)
    .sort();
const expense = (db: Db, id: number) => db.select().from(recurringExpenses).where(eq(recurringExpenses.id, id)).get()!;

/** Hostbox on the Mastercard, 149 kr the 18th, July and August drawn. */
function hostbox() {
  const db = freshDb({ seeded: true });
  const id = db
    .insert(recurringExpenses)
    .values({ name: "Hostbox", amount: 14900, anchorDay: 18, dateBasis: "transaction", paymentMethod: "credit_card", accountId: acc(db, MASTERCARD), matchPattern: "HOSTBOX", shared: true })
    .returning()
    .get().id;
  for (const d of ["2026-07-18", "2026-08-18"]) charge(db, MASTERCARD, d, -14900, "HOSTBOX");
  linkRecurring(db);
  return { db, id };
}

describe("changes.ts", () => {
  const e = { accountId: 2, previousAccountId: 1, accountFrom: "2026-10", anchorMonth: 3, paused: true, lastPeriod: "2026-09" };
  it("the account for a period: the one before the move for the periods before it", () => {
    expect(accountFor(e, "2026-09")).toBe(1);
    expect(accountFor(e, "2026-10")).toBe(2);
    expect(accountFor({ ...e, previousAccountId: null }, "2026-09")).toBe(2);
    // A yearly period is its draw's month.
    expect(periodMonth(e, "2026")).toBe("2026-03");
    expect(accountFor(e, "2027")).toBe(2);
  });
  it("a paused one counts up to its last draw; without one, not at all", () => {
    expect(activeIn(e, "2026-09")).toBe(true);
    expect(activeIn(e, "2026-10")).toBe(false);
    expect(activeIn({ ...e, lastPeriod: null }, "2026-09")).toBe(false);
    expect(activeIn({ ...e, paused: false }, "2027-01")).toBe(true);
  });
});

describe("moved to another card, from a month", () => {
  it("the charges on the old card keep their links; the new card's from the month of the move", async () => {
    const { db, id } = hostbox();
    expect((await patch(db, id, { accountId: acc(db, NORWEGIAN), accountFrom: "2026-10" })).status).toBe(200);
    expect(expense(db, id)).toMatchObject({ accountId: acc(db, NORWEGIAN), previousAccountId: acc(db, MASTERCARD), accountFrom: "2026-10" });
    expect(linkedTo(db, id)).toEqual(["2026-07-18", "2026-08-18"]);

    // September's charge comes with the Mastercard invoice, after the move: still Hostbox's.
    charge(db, MASTERCARD, "2026-09-18", -14900, "HOSTBOX");
    // October on the new card; one on the old card too is not taken as it.
    charge(db, NORWEGIAN, "2026-10-18", -14900, "HOSTBOX");
    const stray = charge(db, MASTERCARD, "2026-10-19", -14900, "HOSTBOX");
    linkRecurring(db);
    expect(linkedTo(db, id)).toEqual(["2026-07-18", "2026-08-18", "2026-09-18", "2026-10-18"]);
    expect(db.select().from(transactions).where(eq(transactions.id, stray)).get()!.recurringExpenseId).toBeNull();
  });

  it("the month drawn on the old card is 'dragen', never 'förfallen' for being there", async () => {
    const { db, id } = hostbox();
    charge(db, MASTERCARD, "2026-09-18", -14900, "HOSTBOX");
    linkRecurring(db);
    await patch(db, id, { accountId: acc(db, NORWEGIAN), accountFrom: "2026-10" });
    const sep = expenseOccurrences(db, "2026-09-25", null).find((o) => o.expenseId === id && o.period === "2026-09")!;
    expect(sep).toMatchObject({ status: "dragen", accountId: acc(db, MASTERCARD) });
    const oct = expenseOccurrences(db, "2026-10-25", null).find((o) => o.expenseId === id && o.period === "2026-10")!;
    // Once Norwegian has imported rows, a missing charge there is 'förfallen'.
    charge(db, NORWEGIAN, "2026-10-02", -5000, "ICA");
    expect(expenseOccurrences(db, "2026-10-25", null).find((o) => o.expenseId === id && o.period === "2026-10")).toMatchObject({ status: "forfallen", accountId: acc(db, NORWEGIAN) });
    expect(oct.accountId).toBe(acc(db, NORWEGIAN));
  });

  it("by default the move holds from the next draw; 'the account was wrong' moves all of it", async () => {
    const { db, id } = hostbox();
    const before = expense(db, id);
    await patch(db, id, { accountId: acc(db, NORWEGIAN) });
    expect(expense(db, id).accountFrom).toBe(periodMonth(before, nextOccurrence(before, todayLocal())!.period));
    expect(linkedTo(db, id)).toEqual(["2026-07-18", "2026-08-18"]);
    // A correction: no account before, the Mastercard charges aren't Hostbox's on Norwegian.
    await patch(db, id, { previousAccountId: null });
    expect(expense(db, id)).toMatchObject({ previousAccountId: null, accountFrom: null });
    expect(linkedTo(db, id)).toEqual([]);
  });

  it("a second move keeps the first card's links", async () => {
    const { db, id } = hostbox();
    await patch(db, id, { accountId: acc(db, NORWEGIAN), accountFrom: "2026-09" });
    charge(db, NORWEGIAN, "2026-09-18", -14900, "HOSTBOX");
    linkRecurring(db);
    await patch(db, id, { accountId: acc(db, "Swedbank Privatkonto"), accountFrom: "2026-10" });
    expect(expense(db, id)).toMatchObject({ previousAccountId: acc(db, NORWEGIAN), accountFrom: "2026-10" });
    expect(linkedTo(db, id)).toEqual(["2026-07-18", "2026-08-18", "2026-09-18"]);
  });
});

describe("cancelled after a last draw", () => {
  /** Musikapp on Norwegian, shared, drawn in August and September. */
  function musikapp() {
    const db = freshDb({ seeded: true });
    setSettlementStart(db, "2026-08");
    const id = db
      .insert(recurringExpenses)
      .values({ name: "Musikapp", amount: 14900, anchorDay: 20, dateBasis: "transaction", paymentMethod: "credit_card", accountId: acc(db, NORWEGIAN), matchPattern: "MUSIKAPP", shared: true })
      .returning()
      .get().id;
    for (const d of ["2026-08-20", "2026-09-20"]) charge(db, NORWEGIAN, d, -14900, "MUSIKAPP.COM");
    linkRecurring(db);
    return { db, id };
  }
  const musikappRows = (db: Db) =>
    ["2026-09", "2026-10", "2026-11", "2026-12"].flatMap((m) =>
      sharedMonth(db, m, "2026-09-23")
        .iPaid.groups.flatMap((g) => g.rows)
        .filter((r) => /musikapp/i.test(r.description))
        .map((r) => `${m} ${r.amount} ${r.status ?? "rad"}`),
    );

  it("pausing keeps the drawn charges and still shares them; nothing expected after the last draw", async () => {
    const { db, id } = musikapp();
    const before = musikappRows(db);
    expect(before.filter((r) => r.endsWith("forvantat")).length).toBeGreaterThan(0);

    expect((await patch(db, id, { paused: true })).status).toBe(200);
    // The last draw is the latest charge's month; its links stay, and it is still shared.
    expect(expense(db, id)).toMatchObject({ paused: true, lastPeriod: "2026-09" });
    expect(linkedTo(db, id)).toEqual(["2026-08-20", "2026-09-20"]);
    const after = musikappRows(db);
    expect(after.filter((r) => r.endsWith("dragen"))).toEqual(before.filter((r) => r.endsWith("dragen")));
    expect(after.some((r) => r.endsWith("forvantat"))).toBe(false);
    // Not a draw after it, and not in this view.
    expect(expenseOccurrences(db, "2026-10-01", null, "2026-10-31").some((o) => o.expenseId === id)).toBe(false);
  });

  it("a charge after the last draw is not the subscription's (and not shared); unpausing takes it again", async () => {
    const { db, id } = musikapp();
    await patch(db, id, { paused: true });
    const late = charge(db, NORWEGIAN, "2026-10-20", -14900, "MUSIKAPP.COM");
    linkRecurring(db);
    expect(db.select().from(transactions).where(eq(transactions.id, late)).get()).toMatchObject({ recurringExpenseId: null, shared: false });
    await patch(db, id, { paused: false });
    expect(expense(db, id).lastPeriod).toBeNull();
    expect(linkedTo(db, id)).toEqual(["2026-08-20", "2026-09-20", "2026-10-20"]);
  });

  it("an earlier last draw undoes the links after it; a charge imported late up to it is taken", async () => {
    const { db, id } = musikapp();
    await patch(db, id, { paused: true, lastPeriod: "2026-08" });
    expect(linkedTo(db, id)).toEqual(["2026-08-20"]);
    await patch(db, id, { lastPeriod: "2026-09" });
    expect(linkedTo(db, id)).toEqual(["2026-08-20", "2026-09-20"]);
    expect((await patch(db, id, { lastPeriod: "2026-13" })).status).toBe(400);
  });
});

describe("not drawn for a while", () => {
  /** Musikapp on Norwegian, shared: drawn in June, paused in July and August, drawn again in September. */
  function musikapp() {
    const db = freshDb({ seeded: true });
    setSettlementStart(db, "2026-06");
    const id = db
      .insert(recurringExpenses)
      .values({ name: "Musikapp", amount: 14900, anchorDay: 20, dateBasis: "transaction", paymentMethod: "credit_card", accountId: acc(db, NORWEGIAN), matchPattern: "MUSIKAPP", shared: true })
      .returning()
      .get().id;
    for (const d of ["2026-06-20", "2026-09-20"]) charge(db, NORWEGIAN, d, -14900, "MUSIKAPP.COM");
    // Norwegian's rows reach past the missed draws.
    charge(db, NORWEGIAN, "2026-09-22", -5000, "ICA");
    linkRecurring(db);
    return { db, id };
  }
  const mark = (db: Db, id: number, period: string, body: object) =>
    createApp(db, { databasePath: ":memory:" }).request(`/api/recurring-expenses/${id}/marks/${period}`, {
      method: "PUT",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    });
  const expectedRows = (db: Db) =>
    ["2026-07", "2026-08", "2026-09", "2026-10"].flatMap((m) =>
      sharedMonth(db, m, "2026-09-23")
        .iPaid.groups.flatMap((g) => g.rows)
        .filter((r) => /musikapp/i.test(r.description) && r.status === "forvantat")
        .map((r) => r.date),
    );
  const musikappsTasks = (db: Db, id: number) => findings(db, "2026-09-23").filter((f) => f.expenseId === id).map((f) => `${f.kind} ${f.period}`);

  it("the months marked are neither expected, missed nor shared; the drawn ones still are", async () => {
    const { db, id } = musikapp();
    expect(expectedRows(db)).toEqual(expect.arrayContaining(["2026-07-20", "2026-08-20"]));
    expect(musikappsTasks(db, id)).toContain("missed_charge 2026-08");

    for (const p of ["2026-07", "2026-08"]) expect((await mark(db, id, p, { skipped: true })).status).toBe(200);
    expect(expectedRows(db).filter((d) => d < "2026-09")).toEqual([]);
    expect(musikappsTasks(db, id)).toEqual([]);
    expect(expenseOccurrences(db, "2026-08-01", null, "2026-08-31").some((o) => o.expenseId === id)).toBe(false);
    // September's charge is there as before.
    expect(expenseOccurrences(db, "2026-09-23", null).find((o) => o.expenseId === id && o.period === "2026-09")).toMatchObject({ status: "dragen" });
    // Listed on the expense.
    const listed = (await (await createApp(db, { databasePath: ":memory:" }).request("/api/recurring-expenses")).json()) as { id: number; skippedPeriods: string[] }[];
    expect(listed.find((e) => e.id === id)!.skippedPeriods).toEqual(["2026-07", "2026-08"]);
  });

  it("a charge that comes anyway links and counts; a month has one mark, undone by its kind", async () => {
    const { db, id } = musikapp();
    await mark(db, id, "2026-08", { skipped: true });
    charge(db, NORWEGIAN, "2026-08-20", -14900, "MUSIKAPP.COM");
    linkRecurring(db);
    expect(linkedTo(db, id)).toEqual(["2026-06-20", "2026-08-20", "2026-09-20"]);
    expect(expenseOccurrences(db, "2026-08-25", null).find((o) => o.expenseId === id && o.period === "2026-08")).toMatchObject({ status: "dragen" });

    const kinds = () => db.select().from(recurringExpenseMarks).all().map((m) => `${m.period} ${m.kind}`);
    await mark(db, id, "2026-07", { skipped: true });
    await mark(db, id, "2026-07", { paid: true });
    expect(kinds()).toEqual(["2026-08 skipped", "2026-07 paid"]);
    // Undoing 'skipped' leaves a 'paid' alone.
    await mark(db, id, "2026-07", { skipped: false });
    expect(kinds()).toEqual(["2026-08 skipped", "2026-07 paid"]);
    await mark(db, id, "2026-08", { skipped: false });
    expect(kinds()).toEqual(["2026-07 paid"]);
    expect((await mark(db, id, "2026-07", { paid: true, skipped: true })).status).toBe(400);
    expect((await mark(db, id, "2026-07", {})).status).toBe(400);
  });
});

describe("an expense that may be drawn several times a month", () => {
  /** An AI subscription of 1 200 kr the 30th, topped up now and then. */
  function claude() {
    const db = freshDb({ seeded: true });
    const id = db
      .insert(recurringExpenses)
      .values({ name: "AI-abonnemang", amount: 120000, anchorDay: 30, dateBasis: "transaction", paymentMethod: "credit_card", accountId: acc(db, MASTERCARD), matchPattern: "EXEMPELAI" })
      .returning()
      .get().id;
    for (const [d, a] of [["2026-06-30", 100000], ["2026-06-30", 20000], ["2026-07-30", 120000], ["2026-08-30", 20000], ["2026-09-01", 100000], ["2026-09-14", 15000]] as const) charge(db, MASTERCARD, d, -a, "EXEMPELAI SUB");
    linkRecurring(db);
    return { db, id };
  }

  it("takes one a month as it is, and all of them when it says so", async () => {
    const { db, id } = claude();
    expect(linkedTo(db, id)).toHaveLength(3);
    expect((await patch(db, id, { severalPerMonth: true })).status).toBe(200);
    expect(linkedTo(db, id)).toEqual(["2026-06-30", "2026-06-30", "2026-07-30", "2026-08-30", "2026-09-01", "2026-09-14"]);
    // Another account's, or another text, is still not its own.
    charge(db, NORWEGIAN, "2026-07-30", -9900, "EXEMPELAI SUB");
    linkRecurring(db);
    expect(linkedTo(db, id)).toHaveLength(6);
    await patch(db, id, { severalPerMonth: false });
    expect(linkedTo(db, id)).toHaveLength(3);
  });

  it("a month is what its charges add up to: status, price watch and 'uppdatera'", async () => {
    const { db, id } = claude();
    await patch(db, id, { severalPerMonth: true });
    const august = expenseOccurrences(db, "2026-08-31", null).find((o) => o.expenseId === id && o.period === "2026-08")!;
    expect(august).toMatchObject({ status: "dragen", transaction: { amount: -135000 } }); // 14/9 is nearer 30/8 than 30/9
    db.delete(transactions).where(eq(transactions.bookingDate, "2026-09-14")).run();
    const check = (today: string) => latestChargeCheck(db, expense(db, id), undefined, undefined, today);
    expect(check("2026-09-20")).toMatchObject({ changed: false, latest: { amount: -120000 } });
    // Half of it so far: the rest may still come, until its days have passed.
    charge(db, MASTERCARD, "2026-09-30", -60000, "EXEMPELAI SUB");
    linkRecurring(db);
    expect(check("2026-10-01").changed).toBe(false);
    expect(check("2026-10-20").changed).toBe(true);
    // More than expected is a change at once.
    charge(db, MASTERCARD, "2026-10-01", -90000, "EXEMPELAI SUB");
    linkRecurring(db);
    expect(check("2026-10-01")).toMatchObject({ changed: true, latest: { amount: -150000 } });
    await createApp(db, { databasePath: ":memory:" }).request(`/api/recurring-expenses/${id}/accept-latest-amount`, { method: "POST" });
    expect(expense(db, id).amount).toBe(150000);
  });

  it("isn't for a yearly one, or one drawn together with another", async () => {
    const { db, id } = claude();
    expect((await patch(db, id, { severalPerMonth: true, billingCycle: "yearly", anchorMonth: 6 })).status).toBe(400);
    const part = db.insert(recurringExpenses).values({ name: "Del", amount: 1000, paymentMethod: "credit_card", partOfId: id }).returning().get().id;
    expect((await patch(db, id, { severalPerMonth: true })).status).toBe(400);
    await patch(db, part, { partOfId: null });
    expect((await patch(db, id, { severalPerMonth: true })).status).toBe(200);
    expect((await patch(db, part, { partOfId: id })).status).toBe(400);
  });

  it("a top-up in the middle of the month leaves the rest to come, until the day has passed", async () => {
    const { db, id } = claude();
    await patch(db, id, { severalPerMonth: true });
    charge(db, MASTERCARD, "2026-10-20", -15000, "EXEMPELAI SUB");
    linkRecurring(db);
    const october = (today: string) => expenseOccurrences(db, today, null).find((o) => o.expenseId === id && o.period === "2026-10")!;
    expect(october("2026-10-22")).toMatchObject({ status: "kommande", amount: 105000, transaction: null });
    expect(october("2026-10-31")).toMatchObject({ status: "dragen", transaction: { amount: -15000 } });
    charge(db, MASTERCARD, "2026-10-28", -105000, "EXEMPELAI SUB");
    linkRecurring(db);
    expect(october("2026-10-29")).toMatchObject({ status: "dragen", transaction: { amount: -120000 } });
    // Asked about before it is drawn: what is left, and nothing once it all has been.
    db.update(recurringExpenses).set({ remindBeforeCharge: true, amount: 200000 }).where(eq(recurringExpenses.id, id)).run();
    expect(findings(db, "2026-10-29").find((f) => f.kind === "charge_coming")).toMatchObject({ amount: 80000 });
    db.update(recurringExpenses).set({ amount: 120000 }).where(eq(recurringExpenses.id, id)).run();
    expect(findings(db, "2026-10-29").find((f) => f.kind === "charge_coming")).toBeUndefined();
  });

  it("shared: every charge is in one month's settlement, and an extra one is own again when it is turned off", async () => {
    const { db, id } = claude();
    setSettlementStart(db, "2026-06");
    await patch(db, id, { shared: true, severalPerMonth: true });
    const rows = db.select().from(transactions).where(eq(transactions.recurringExpenseId, id)).all();
    expect(rows.every((r) => r.shared)).toBe(true);
    const counted = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"].flatMap((m) =>
      sharedMonth(db, m, "2026-12-31").iPaid.groups.flatMap((g) => g.rows).filter((r) => r.id !== null).map((r) => r.id),
    );
    expect([...counted].sort()).toEqual(rows.map((r) => r.id).sort());
    await patch(db, id, { severalPerMonth: false });
    const left = db.select().from(transactions).where(eq(transactions.shared, true)).all();
    expect(left.map((r) => r.recurringExpenseId)).toEqual([id, id, id]);
    // On the shared card an extra one was shared to begin with, and stays so.
    db.update(recurringExpenses).set({ accountId: acc(db, NORWEGIAN) }).where(eq(recurringExpenses.id, id)).run();
    db.update(transactions).set({ accountId: acc(db, NORWEGIAN), source: "norwegian", shared: true }).run();
    await patch(db, id, { severalPerMonth: true });
    await patch(db, id, { severalPerMonth: false });
    expect(db.select().from(transactions).where(eq(transactions.shared, false)).all()).toHaveLength(0);
  });

  it("changing plan from a charge expects what that month came to", async () => {
    const { db, id } = claude();
    await patch(db, id, { severalPerMonth: true });
    charge(db, MASTERCARD, "2026-10-28", -24900, "EXEMPELAI SUB");
    const up = charge(db, MASTERCARD, "2026-10-30", -93700, "EXEMPELAI SUB");
    linkRecurring(db);
    const post = (path: string, body: object) =>
      createApp(db, { databasePath: ":memory:" }).request(`/api/recurring-expenses/${id}/${path}`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
    expect((await post("change-plan", { transactionId: up, amount: 118600 })).status).toBe(200);
    expect(latestChargeCheck(db, expense(db, id), undefined, undefined, "2026-11-20")).toMatchObject({ expected: 118600, changed: false });
    expect((await post("undo-plan-change", { transactionId: up })).status).toBe(200);
    expect(expense(db, id).amount).toBe(120000);
  });

  it("priced in a currency: 'uppdatera' raises the price in it, so the next rate doesn't take it back", async () => {
    const { db, id } = claude();
    await patch(db, id, { severalPerMonth: true });
    db.delete(transactions).run();
    db.update(recurringExpenses).set({ currency: "EUR", foreignAmount: 9000, vatPercent: 25, amount: 123750 }).where(eq(recurringExpenses.id, id)).run();
    for (const d of ["2026-10-29", "2026-10-30"]) charge(db, MASTERCARD, d, -123750, "EXEMPELAI SUB");
    linkRecurring(db);
    const accept = () => createApp(db, { databasePath: ":memory:" }).request(`/api/recurring-expenses/${id}/accept-latest-amount`, { method: "POST" });
    expect((await accept()).status).toBe(200);
    expect(expense(db, id).foreignAmount).toBe(18000);
    // The charges say what they were in euro: exactly that.
    db.update(transactions).set({ foreignCurrency: "EUR", foreignAmount: -12500 }).run();
    expect((await accept()).status).toBe(200);
    expect(expense(db, id).foreignAmount).toBe(20000);
  });
});
