import { describe, expect, it } from "vitest";
import { looksSwapped, priceNear } from "./swap";

const PRICES = [
  { id: 2, date: "2026-09-20", price: 2_000 },
  { id: 1, date: "2026-09-10", price: 1_900 },
];

describe("priceNear", () => {
  it("takes the latest price entered on or before the day", () => {
    expect(priceNear(PRICES, "2026-10-04")?.price).toBe(2_000);
    expect(priceNear(PRICES, "2026-09-20")?.price).toBe(2_000);
    expect(priceNear(PRICES, "2026-09-19")?.price).toBe(1_900);
  });

  it("falls back to the first price after it, and to nothing without prices", () => {
    expect(priceNear(PRICES, "2026-08-01")?.price).toBe(1_900);
    expect(priceNear([], "2026-08-01")).toBeNull();
  });
});

describe("looksSwapped", () => {
  it.each([
    [2_010, 4_800],
    [1_950, 2_600],
    [1_800, 5_200],
  ])("sees %i litres at %i öre as the wrong way round, but not the other way", (litresE2, priceOre) => {
    expect(looksSwapped(litresE2, priceOre, 2_000)).toBe(true);
    expect(looksSwapped(priceOre, litresE2, 2_000)).toBe(false);
  });

  it("leaves a price that has merely moved alone, also when the litres are nearer", () => {
    expect(looksSwapped(1_950, 2_200, 2_000)).toBe(false);
  });

  it("without a known price asks about one no diesel has had", () => {
    expect(looksSwapped(1_849, 5_820, null)).toBe(true);
    expect(looksSwapped(5_820, 1_849, null)).toBe(false);
    expect(looksSwapped(5_000, 5_000, null)).toBe(false);
  });

  it("leaves an odd price alone when the litres would be an odder one", () => {
    expect(looksSwapped(5_000, 1_400, 2_000)).toBe(false);
  });
});
