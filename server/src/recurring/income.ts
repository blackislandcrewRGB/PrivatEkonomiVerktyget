import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { accounts, recurringIncome, transactions } from "../db/schema.js";
import { categoryIdByKey } from "../db/seed.js";
import { merchantText } from "../categorize/counterparty.js";
import { todayLocal } from "../overview/dates.js";
import { DAY_TOLERANCE, likeAmount, nearestDue, patternMatches } from "./link.js";

export interface IncomeSuggestion {
  name: string;
  accountId: number;
  accountName: string;
  amount: number; // öre, rounded to whole kronor
  dayOfMonth: number;
  matchPattern: string;
  basedOn: { bookingDate: string; amount: number }[];
}

const MAX_AGE_DAYS = 62;

/**
 * Suggests a recurring 'Lön' per account from its three latest salary rows:
 * average amount and the most common booking day. Only for accounts with a
 * recent salary and no active recurring income already matching it, by its
 * text or by one of the rows being linked to it: a salary that comes with a
 * new bank text is still the one there is, and a second income for it would
 * count it twice in every forecast. Never saved automatically; the user confirms.
 */
export function suggestRecurringIncome(db: Db, today: string = todayLocal()): IncomeSuggestion[] {
  const salaryCategory = categoryIdByKey(db, "salary");
  if (salaryCategory === undefined) return [];
  const incomes = db.select().from(recurringIncome).where(eq(recurringIncome.active, true)).all();

  const out: IncomeSuggestion[] = [];
  for (const account of db.select().from(accounts).all()) {
    const rows = db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.accountId, account.id),
          eq(transactions.categoryId, salaryCategory),
          gt(transactions.amount, 0),
          isNull(transactions.deletedAt),
        ),
      )
      .orderBy(desc(transactions.bookingDate), desc(transactions.id))
      .limit(3)
      .all();
    if (rows.length < 3) continue;
    const ageDays = (Date.parse(today) - Date.parse(rows[0].bookingDate)) / 86_400_000;
    if (ageDays > MAX_AGE_DAYS) continue;

    const pattern = merchantText(rows[0].descriptionClean).toLocaleUpperCase("sv");
    const covered = incomes.some(
      (i) =>
        rows.some((r) => r.recurringIncomeId === i.id) ||
        (i.accountId === account.id && i.matchPattern && rows[0].descriptionClean.toLocaleUpperCase("sv").includes(i.matchPattern.toLocaleUpperCase("sv"))),
    );
    if (covered) continue;

    const days = rows.map((r) => Number(r.bookingDate.slice(8, 10)));
    const counts = new Map<number, number>();
    for (const d of days) counts.set(d, (counts.get(d) ?? 0) + 1);
    const top = Math.max(...counts.values());
    const dayOfMonth = top > 1 ? [...counts].find(([, n]) => n === top)![0] : [...days].sort((a, b) => a - b)[1];

    const avg = rows.reduce((s, r) => s + r.amount, 0) / rows.length;
    out.push({
      name: "Lön",
      accountId: account.id,
      accountName: account.name,
      amount: Math.round(avg / 100) * 100,
      dayOfMonth,
      matchPattern: pattern,
      basedOn: rows.map((r) => ({ bookingDate: r.bookingDate, amount: r.amount })),
    });
  }
  return out;
}

/** How many of an income's latest payments say what it looks like now. */
const LATEST = 3;

/**
 * The active income that already has the payments a new (or changed) one
 * would match: same account, near its day, about its amount, and its pattern in
 * the text of one of the latest rows linked to the other. Two of them would
 * each expect the same money every month. The amount tells two payments from
 * the same payer a few days apart (barnbidrag and föräldrapenning).
 */
export function incomeAlreadyThere(db: Db, income: { accountId: number | null; amount: number; dayOfMonth: number; matchPattern: string | null }, exceptId?: number) {
  if (!income.matchPattern) return null;
  for (const other of db.select().from(recurringIncome).where(eq(recurringIncome.active, true)).all()) {
    if (other.id === exceptId) continue;
    const latest = db
      .select({ accountId: transactions.accountId, amount: transactions.amount, bookingDate: transactions.bookingDate, text: transactions.descriptionClean })
      .from(transactions)
      .where(and(eq(transactions.recurringIncomeId, other.id), isNull(transactions.deletedAt)))
      .orderBy(desc(transactions.bookingDate), desc(transactions.id))
      .limit(LATEST)
      .all();
    if (latest.some((t) => t.accountId === income.accountId && likeAmount(t.amount, income.amount) && patternMatches(income.matchPattern, t.text) && nearestDue(t.bookingDate, income.dayOfMonth).distance <= DAY_TOLERANCE)) return other;
  }
  return null;
}
