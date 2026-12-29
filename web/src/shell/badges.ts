import { useSyncExternalStore } from "react";
import { getJson, type ManualDataItem, type ReviewCounts } from "../api";
import type { ViewId } from "./routes";

// The menu's badges: rows to review, and what is late on Fyll i. Refreshed on start, when the
// window gets focus again, and whenever a view calls refreshBadges().
let toReview: number | null = null;
let toFill: number | null = null;
const listeners = new Set<() => void>();

export function refreshBadges() {
  getJson<ReviewCounts>("/review/counts").then(
    (c) => {
      toReview = c.uncategorized + c.duplicates;
      listeners.forEach((l) => l());
    },
    () => {},
  );
  getJson<ManualDataItem[]>("/manual-data").then(
    (items) => {
      toFill = items.filter((i) => i.status === "overdue" || i.status === "never").length;
      listeners.forEach((l) => l());
    },
    () => {},
  );
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const useReviewCount = () => useSyncExternalStore(subscribe, () => toReview);
/** What is late or never given on Fyll i; what is soon due doesn't count. */
export const useFillCount = () => useSyncExternalStore(subscribe, () => toFill);

/** A view's badge in the menu, with what it counts; null when there is nothing. */
export function useViewBadges(): Partial<Record<ViewId, { count: number; label: string }>> {
  const review = useReviewCount();
  const fill = useFillCount();
  return {
    ...(review ? { transactions: { count: review, label: `${review} att granska` } } : {}),
    ...(fill ? { fillin: { count: fill, label: `${fill} att fylla i` } } : {}),
  };
}
