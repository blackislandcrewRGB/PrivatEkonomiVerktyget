import { and, asc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { fuelFills, fuelPrices, transactions, type FuelFill } from "../db/schema.js";
import { nationalDieselPrice } from "../prices/diesel.js";
import { FuelError, listPrices, priceOn } from "./fuel.js";

/**
 * Tankningen som den står på kvittot.
 *
 * The bank says what a fill-up cost. The receipt says how many litres that
 * bought, at what price, and what was taken off — and those four numbers
 * check each other, so a typo in one of them is caught at the door instead of
 * quietly moving a consumption figure.
 *
 * **The price actually paid is not stored.** It is the total over the litres,
 * worked out when needed. A stored fifth number could disagree with the four
 * it came from, and then nobody would know which to believe.
 */

export interface FillInput {
  /** The receipt's own day, which can be the day before the bank's. */
  date: string;
  /** Hundredths of a litre: 60,44 l = 6044. */
  litresE2: number;
  /** Öre per litre as displayed at the pump, before any discount. */
  listPriceOre: number;
  /** The discount on the whole fill-up, in öre. */
  discountOre?: number;
  /** What was actually charged, in öre. */
  amountOre: number;
  transactionId?: number | null;
  station?: string | null;
  note?: string | null;
  /** The receipt has been looked at again: litres and price are right although they look swapped. */
  confirmed?: boolean;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Rounding on the receipt itself: the two ends may differ by an öre, never more. */
export const RECEIPT_TOLERANCE_ORE = 2;

/** Öre per litre actually paid: the total over the litres. */
export const paidPerLitre = (fill: Pick<FuelFill, "amountOre" | "litresE2">) => Math.round((fill.amountOre * 100) / fill.litresE2);

/** The discount as öre per litre, which is how a fuel discount is usually given. */
export const discountPerLitre = (fill: Pick<FuelFill, "discountOre" | "litresE2">) => Math.round((fill.discountOre * 100) / fill.litresE2);

/** Litres as a number, for arithmetic that isn't money. */
export const litresOf = (fill: Pick<FuelFill, "litresE2">) => fill.litresE2 / 100;

function check(db: Db, input: FillInput): void {
  if (!DATE.test(input.date)) throw new FuelError("Datum ska vara ÅÅÅÅ-MM-DD.");
  if (!Number.isInteger(input.litresE2) || input.litresE2 <= 0) throw new FuelError("Antalet liter ska vara hundradelar av en liter, mer än noll.");
  if (!Number.isInteger(input.listPriceOre) || input.listPriceOre < 100 || input.listPriceOre > 10_000) throw new FuelError("Literpriset ska vara mellan 1 och 100 kr.");
  if (!Number.isInteger(input.amountOre) || input.amountOre <= 0) throw new FuelError("Beloppet ska vara ett antal öre, mer än noll.");
  const discount = input.discountOre ?? 0;
  if (!Number.isInteger(discount) || discount < 0) throw new FuelError("Rabatten ska vara ett antal öre, 0 eller mer.");

  // The receipt's own arithmetic: price × litres − discount = total. Getting
  // this wrong is how a mistyped litre count turns into a consumption figure
  // nobody can explain.
  const gross = Math.round((input.listPriceOre * input.litresE2) / 100);
  const off = Math.abs(gross - discount - input.amountOre);
  if (off > RECEIPT_TOLERANCE_ORE) {
    throw new FuelError(
      `Kvittot går inte ihop: ${(input.listPriceOre / 100).toFixed(2)} kr/l × ${(input.litresE2 / 100).toFixed(2)} l − ${(discount / 100).toFixed(2)} kr rabatt blir ${((gross - discount) / 100).toFixed(2)} kr, inte ${(input.amountOre / 100).toFixed(2)} kr.`,
    );
  }

  // Litres and price in each other's fields pass the arithmetic, and every
  // consumption figure after it is wrong. Refused until it is said to be right.
  if (!input.confirmed && looksSwapped(db, input)) {
    throw new FuelError(
      `Liter och literpris ser omkastade ut: ${(input.listPriceOre / 100).toFixed(2)} kr/l är långt från vad diesel kostade, och ${(input.litresE2 / 100).toFixed(2)} ligger närmare. Byt plats på dem, eller bekräfta att kvittot stämmer.`,
      "swapped",
    );
  }

  // And against the bank, which is the authority on what left the account.
  if (input.transactionId != null) {
    const tx = db.select({ amount: transactions.amount }).from(transactions).where(eq(transactions.id, input.transactionId)).get();
    if (!tx) throw new FuelError(`Transaktion ${input.transactionId} finns inte.`);
    if (Math.abs(Math.abs(tx.amount) - input.amountOre) > RECEIPT_TOLERANCE_ORE) {
      throw new FuelError(`Kvittots ${(input.amountOre / 100).toFixed(2)} kr stämmer inte med transaktionens ${(Math.abs(tx.amount) / 100).toFixed(2)} kr.`);
    }
  }
}

/** Above this no diesel has cost, in öre per litre: what a price is held against when no other is known. */
const HIGHEST_PRICE = 3_500;

/** What diesel cost around a day: the price entered nearest before it, else the week's national average. */
const knownPrice = (db: Db, date: string) => priceOn(listPrices(db), date)?.price ?? nationalDieselPrice(db, date)?.ore;

/**
 * Litres and price in each other's fields: the price is more than 15 % from
 * the known one, and the litre figure would be the closer price. The same
 * rule as web/src/views/commute/swap.ts, with the national average where no
 * price is entered.
 */
function looksSwapped(db: Db, f: Pick<FillInput, "date" | "litresE2" | "listPriceOre">): boolean {
  const known = knownPrice(db, f.date);
  if (known === undefined) return f.listPriceOre > HIGHEST_PRICE && f.litresE2 <= HIGHEST_PRICE;
  const off = (ore: number) => Math.abs(ore - known);
  return off(f.listPriceOre) > known * 0.15 && off(f.litresE2) < off(f.listPriceOre);
}

/**
 * Whether the receipt's price can be believed as the price of the day: not
 * one that looks swapped, also when it was confirmed or saved before such a
 * receipt was refused.
 */
function believable(db: Db, f: FuelFill): boolean {
  const known = knownPrice(db, f.date);
  if (known === undefined) return f.listPriceOre <= HIGHEST_PRICE;
  const off = (ore: number) => Math.abs(ore - known);
  return off(f.listPriceOre) <= known * 0.15 || off(f.litresE2) >= off(f.listPriceOre);
}

/**
 * The day's diesel price from its receipts, the first one that can be
 * believed. A price typed in for the day (one without a receipt) stays.
 */
function priceFromFills(db: Db, date: string): void {
  const now = db.select().from(fuelPrices).where(eq(fuelPrices.date, date)).get();
  if (now && now.fillId === null) return;
  if (now) db.delete(fuelPrices).where(eq(fuelPrices.id, now.id)).run();
  const fill = db.select().from(fuelFills).where(eq(fuelFills.date, date)).orderBy(asc(fuelFills.id)).all().find((f) => believable(db, f));
  if (fill) db.insert(fuelPrices).values({ date, price: fill.listPriceOre, fillId: fill.id }).run();
}

/**
 * Stores a receipt. One per transaction: entering the same one again updates
 * it rather than making a second fill-up out of one tank of diesel.
 *
 * Its pump price becomes the day's diesel price as well (Inställningar ›
 * Bil), so that isn't typed in twice. A price already entered for the day
 * stays.
 */
export function saveFill(db: Db, input: FillInput): FuelFill {
  check(db, input);
  const values = {
    date: input.date,
    litresE2: input.litresE2,
    listPriceOre: input.listPriceOre,
    discountOre: input.discountOre ?? 0,
    amountOre: input.amountOre,
    transactionId: input.transactionId ?? null,
    station: input.station?.trim() || null,
    note: input.note?.trim() || null,
  };
  return db.transaction((txn) => {
    const tx = txn as unknown as Db;
    const before = values.transactionId === null ? undefined : tx.select().from(fuelFills).where(eq(fuelFills.transactionId, values.transactionId)).get();
    const fill = before
      ? tx.update(fuelFills).set({ ...values, updatedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))` }).where(eq(fuelFills.id, before.id)).returning().get()
      : tx.insert(fuelFills).values(values).returning().get();
    if (before && before.date !== fill.date) priceFromFills(tx, before.date);
    priceFromFills(tx, fill.date);
    return fill;
  });
}

export function deleteFill(db: Db, id: number): void {
  db.transaction((txn) => {
    const tx = txn as unknown as Db;
    const gone = tx.delete(fuelFills).where(eq(fuelFills.id, id)).returning().get();
    // Its price went with it; another receipt of the day may have one.
    if (gone) priceFromFills(tx, gone.date);
  });
}

export function listFills(db: Db, range: { from?: string; to?: string } = {}): FuelFill[] {
  const where = [];
  if (range.from) where.push(gte(fuelFills.date, range.from));
  if (range.to) where.push(lte(fuelFills.date, range.to));
  return db
    .select()
    .from(fuelFills)
    .where(where.length ? and(...where) : undefined)
    .orderBy(asc(fuelFills.date))
    .all();
}

/**
 * The receipts by the transaction they belong to, for the months to read.
 *
 * Keyed by transaction rather than by day: two fill-ups in one day are two
 * receipts, and a date would put them on top of each other.
 */
export function fillsByTransaction(db: Db): Map<number, FuelFill> {
  const rows = db.select().from(fuelFills).where(sql`${fuelFills.transactionId} is not null`).all();
  return new Map(rows.map((f) => [f.transactionId!, f]));
}

/**
 * A fuel transaction that has no receipt yet, newest first — what the view
 * offers to fill in.
 */
export function fillsMissing(db: Db, categoryId: number | null, from: string, to: string): { id: number; date: string; amountOre: number; description: string }[] {
  if (categoryId === null) return [];
  return db
    .select({
      id: transactions.id,
      date: sql<string>`coalesce(${transactions.transactionDate}, ${transactions.bookingDate})`,
      amountOre: sql<number>`-${transactions.amount}`,
      description: sql<string>`coalesce(${transactions.label}, ${transactions.descriptionClean})`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.categoryId, categoryId),
        isNull(transactions.deletedAt),
        eq(transactions.isTransfer, false),
        sql`coalesce(${transactions.transactionDate}, ${transactions.bookingDate}) between ${from} and ${to}`,
        sql`${transactions.amount} < 0`,
        sql`not exists (select 1 from fuel_fills f where f.transaction_id = ${transactions.id})`,
      ),
    )
    .orderBy(sql`coalesce(${transactions.transactionDate}, ${transactions.bookingDate}) desc`)
    .all();
}
