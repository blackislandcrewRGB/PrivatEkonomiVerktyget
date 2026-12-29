import type { Db } from "./client.js";

class Rollback extends Error {}

/** Runs `fn` in a transaction that is always rolled back: what a save would give, with nothing saved. */
export function dryRun<T>(db: Db, fn: (tx: Db) => T): T {
  let out: { value: T } | undefined;
  try {
    db.transaction((tx) => {
      out = { value: fn(tx as unknown as Db) };
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  return out!.value;
}
