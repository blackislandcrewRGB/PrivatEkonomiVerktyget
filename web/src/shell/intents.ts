import { useEffect, useRef, useState } from "react";
import type { ManualDataForm } from "../api";

/**
 * Something the command palette asks a view to do once it is shown ('open
 * the new-expense form', 'edit this balance'). Set before navigating; the
 * view consumes it with useIntent when it mounts or is already showing.
 */
export type Intent =
  | { kind: "imports.pickFile" }
  /** Dropped somewhere in the window: read by the file inbox of the view shown. */
  | { kind: "files.dropped"; files: File[] }
  | { kind: "recurring.new" }
  | { kind: "overview.editBalance"; accountId: number }
  | { kind: "items.open"; itemId: number }
  | { kind: "cashflow.afford" }
  | FormIntent;

/** Fyll i: opens the form a row is about (form.receipt, form.pension with its id …). */
type FormIntent = { [F in ManualDataForm]: { kind: `form.${F}`; id?: number } }[ManualDataForm];

let pending: Intent | null = null;
const listeners = new Set<() => void>();

export function requestIntent(intent: Intent) {
  pending = intent;
  // Let the target view render first.
  setTimeout(() => listeners.forEach((l) => l()), 0);
}

/** Runs `handler` for a pending intent of this kind, then clears it. */
export function useIntent<K extends Intent["kind"]>(kind: K, handler: (intent: Extract<Intent, { kind: K }>) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const check = () => {
      if (pending?.kind === kind) {
        const intent = pending as Extract<Intent, { kind: K }>;
        pending = null;
        ref.current(intent);
      }
    };
    listeners.add(check);
    check();
    return () => {
      listeners.delete(check);
    };
  }, [kind]);
}

/** The same for a form asked for from Fyll i, which waits until its data is in (`ready`). */
export function useFormIntent(form: ManualDataForm, ready: boolean, open: (id: number | undefined) => void) {
  const [wanted, setWanted] = useState<{ id?: number } | null>(null);
  useIntent(`form.${form}`, (i) => setWanted({ id: (i as FormIntent).id }));
  const ref = useRef(open);
  ref.current = open;
  useEffect(() => {
    if (!wanted || !ready) return;
    setWanted(null);
    ref.current(wanted.id);
  }, [wanted, ready]);
}
