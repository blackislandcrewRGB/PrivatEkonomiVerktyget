import type { FuelPrice } from "../../api";

/**
 * Litres and price typed into each other's fields.
 *
 * The form's own check cannot see it: litres times price is the same amount
 * either way round, so 19,50 l at 48,00 kr adds up exactly as well as 48,00 l
 * at 19,50 kr. What tells them apart is what diesel costs, and the prices
 * entered under Inställningar › Bil know that.
 */

/** How far from the known price a typed one may be before it is worth asking about. */
const TOLERANCE = 0.15;

/** Above this no diesel has cost, in öre per litre: the measure when no price is entered. */
const HIGHEST_PRICE = 3_500;

/** The price that applied on a day: the latest entered on or before it, else the first one after. */
export function priceNear(prices: FuelPrice[], date: string): FuelPrice | null {
  const byDate = [...prices].sort((a, b) => a.date.localeCompare(b.date));
  return byDate.filter((p) => p.date <= date).at(-1) ?? byDate[0] ?? null;
}

/**
 * True when the typed price is far from the known one and the litre figure
 * would be the closer price. Both are hundredths, so they compare as they are.
 * The server leaves such a price out of the diesel prices (server/src/fuel/fills.ts).
 */
export function looksSwapped(litresE2: number, listPriceOre: number, knownOre: number | null): boolean {
  if (knownOre === null) return listPriceOre > HIGHEST_PRICE && litresE2 <= HIGHEST_PRICE;
  const off = (ore: number) => Math.abs(ore - knownOre);
  return off(listPriceOre) > knownOre * TOLERANCE && off(litresE2) < off(listPriceOre);
}
