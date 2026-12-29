import { useEffect, useState } from "react";
import { uploadPayslips, type PayslipResult } from "../../api";
import { cn } from "../../lib/cn";
import { navigate } from "../../shell/routes";
import { kr } from "../overview/format";
import { CONSTANT_FIELDS } from "../settings/sections/Salary";
import { FileCard, SavedCard } from "./FileCard";

type Read = Awaited<ReturnType<typeof uploadPayslips>>;
const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString("sv-SE", { month: "long", year: "numeric" });
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("sv-SE", { day: "numeric", month: "short", year: "numeric" }).replace(".", "");
const STATUS: Record<PayslipResult["status"], string> = { new: "Ny", updated: "Kompletteras med semestersaldot", exists: "Redan inläst", error: "Kunde inte läsas" };
const isNew = (r: PayslipResult) => r.status === "new" || r.status === "updated";

const fieldLabel = (key: string) => CONSTANT_FIELDS.find((f) => f.key === key)?.label ?? key;
const fieldValue = (key: string, v: number | null) =>
  v === null
    ? "–"
    : CONSTANT_FIELDS.find((f) => f.key === key)?.kind === "kr"
      ? `${(v / 100).toLocaleString("sv-SE", { maximumFractionDigits: 2 })} kr`
      : v.toLocaleString("sv-SE");

/** Lönespecar before they are saved: what each says, and the constants in Lön they change. */
export function PayslipFiles({ files, onSaved, onClose }: { files: File[]; onSaved: () => void; onClose: () => void }) {
  const [read, setRead] = useState<Read | null>(null);
  const [saved, setSaved] = useState<PayslipResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    uploadPayslips(files, true).then(setRead, (e) => setError((e as Error).message));
    // Once per drop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const title = files.length === 1 ? "Lönespec" : "Lönespecar";
  if (saved)
    return (
      <SavedCard
        text={`${saved.length === 1 ? "Lönespecen" : `${saved.length} lönespecar`} för ${saved.map((r) => (r.payDate ? day(r.payDate) : r.filename)).join(", ")} är inläst${saved.length === 1 ? "" : "a"}.`}
        show="Visa Lön"
        onShow={() => navigate("salary")}
      />
    );
  if (!read) return <FileCard title={title} error={error} onClose={onClose} />;

  // The results come in the order the files were sent.
  const wanted = files.filter((_, i) => isNew(read.results[i]));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await uploadPayslips(wanted);
      setSaved(r.results.filter(isNew));
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <FileCard
      title={title}
      error={error}
      onClose={onClose}
      save={wanted.length ? { label: wanted.length === 1 ? "Spara lönespecen" : `Spara ${wanted.length} lönespecar`, run: save, disabled: busy } : undefined}
    >
      <ul className="divide-y divide-hairline">
        {read.results.map((r, i) => (
          <li key={i} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-2">
            <span className="min-w-0 flex-1 basis-56 font-medium">{r.payDate ? `Utbetald ${day(r.payDate)}` : r.filename}</span>
            {r.slip && (
              <span className="text-ink-2 tabular-nums">
                {[
                  r.slip.workMonth && `arbete i ${monthName(r.slip.workMonth)}`,
                  r.slip.gross !== null && `brutto ${kr(r.slip.gross)}`,
                  r.slip.net !== null && `netto ${kr(r.slip.net)}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
            <span className={cn("text-[12px]", r.status === "error" ? "text-alarm" : isNew(r) ? "text-positive-text" : "text-ink-3")}>{r.error ?? STATUS[r.status]}</span>
          </li>
        ))}
      </ul>
      {read.changed.map((c) => (
        <p key={c.month} className="text-[12px] text-ink-2">
          Ändrar i Lön från {monthName(c.month)}:{" "}
          {c.changes.map((x) => `${fieldLabel(x.field)} ${x.from === null ? "" : `${fieldValue(x.field, x.from)} → `}${fieldValue(x.field, x.to)}`).join(", ")}
        </p>
      ))}
      <p className="text-[11px] text-ink-3">Inget är sparat än. Personnummer, namn, adress och anställningsnummer sparas aldrig, inte heller filen.</p>
    </FileCard>
  );
}
