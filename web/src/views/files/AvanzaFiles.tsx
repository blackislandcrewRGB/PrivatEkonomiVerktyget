import { useEffect, useState } from "react";
import { previewAvanzaStatements, uploadAvanzaStatements } from "../../api";
import { navigate } from "../../shell/routes";
import { kr } from "../overview/format";
import { FileCard, SavedCard } from "./FileCard";

/** Avanza's kontobesked before they are saved: the account, the period and its sums. */
export function AvanzaFiles({ files, onSaved, onClose }: { files: File[]; onSaved: () => void; onClose: () => void }) {
  const [read, setRead] = useState<Awaited<ReturnType<typeof previewAvanzaStatements>> | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    previewAvanzaStatements(files).then(setRead, (e) => setError((e as Error).message));
    // Once per drop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const n = files.length;
  if (saved)
    return (
      <SavedCard
        text={`${n === 1 ? "Kontobeskedet" : `${n} kontobesked`} från Avanza är inläst${n === 1 ? "" : "a"}.`}
        show="Visa Sparande"
        onShow={() => navigate("analysis", { search: "?flik=sparande" })}
      />
    );
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await uploadAvanzaStatements(files);
      setSaved(true);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <FileCard
      title="Kontobesked från Avanza"
      error={error}
      onClose={onClose}
      save={read ? { label: n === 1 ? "Spara kontobeskedet" : `Spara ${n} kontobesked`, run: save, disabled: busy } : undefined}
    >
      {read && (
        <>
          <ul className="divide-y divide-hairline">
            {read.map((s, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-2">
                <span className="min-w-0 flex-1 basis-56 font-medium">
                  {s.account === "isk" ? "ISK" : "Kreditkonto"} {s.periodFrom} – {s.periodTo}
                </span>
                <span className="text-ink-2 tabular-nums">
                  {s.movements} {s.movements === 1 ? "händelse" : "händelser"} · insatt {kr(s.depositedOre)} · uttaget {kr(s.withdrawnOre)}
                </span>
                {s.replaces && <span className="text-[12px] text-caution-text">Ersätter det som är inläst för perioden</span>}
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-ink-3">Inget är sparat än. Bara belopp och datum sparas, inte namn, kontonummer eller filen.</p>
        </>
      )}
    </FileCard>
  );
}
