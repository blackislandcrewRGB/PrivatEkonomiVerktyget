import { useEffect, useMemo, useState } from "react";
import { CircleCheck } from "lucide-react";
import { ApiError, formatSek, getJson, uploadImports, type Account, type BatchResult, type IncomeSuggestion } from "../../api";
import { Card } from "../../components/Card";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { ErrorBox, FileTable } from "./FileTable";

type Choice = number | "new" | "";

/**
 * The bank's files, invoices, rent notices and tax return receipts before
 * they are imported: the preview as a table per file with one 'Importera N
 * filer', and afterwards what it became. Mounted anew for every drop.
 */
export function BankFiles({ files, accounts, onDone, onCancel }: { files: File[]; accounts: Account[]; onDone: () => void; onCancel: () => void }) {
  const [preview, setPreview] = useState<BatchResult | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [done, setDone] = useState<BatchResult | null>(null);
  const [suggestions, setSuggestions] = useState<IncomeSuggestion[]>([]);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const accountMap = (c: Record<string, Choice>) => Object.fromEntries(Object.entries(c).filter(([, v]) => v !== "")) as Record<string, number | "new">;

  const runPreview = async (fs: File[], c: Record<string, Choice>) => {
    setBusy(true);
    setError(null);
    try {
      const p = await uploadImports(fs, { dryRun: true, accountMap: accountMap(c) });
      setPreview(p);
      setChoices(Object.fromEntries(p.accounts.map((a) => [a.ref, c[a.ref] ?? a.accountId ?? ""])));
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(String(e)));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void runPreview(files, {});
    // Once per drop: a changed account asks again itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Only files that parsed and have something new are sent for real.
  const toImport = useMemo(() => {
    if (!preview) return [];
    const wanted = new Set(preview.files.filter((f) => f.ok && !f.alreadyImported).map((f) => f.index));
    return files.filter((_, i) => wanted.has(i));
  }, [preview, files]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await uploadImports(toImport, { dryRun: false, accountMap: accountMap(choices) });
      setDone(r);
      setPreview(null);
      onDone();
      getJson<IncomeSuggestion[]>("/recurring-income/suggestions").then(setSuggestions);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(String(e)));
    } finally {
      setBusy(false);
    }
  };

  const unchosen = preview?.accounts.filter((a) => choices[a.ref] === "") ?? [];

  return (
    <>
      {error && <ErrorBox error={error} />}

      {preview && (
        <Card className="space-y-4" aria-labelledby="preview-title">
          <h2 id="preview-title" className="text-base font-semibold">
            Förhandsgranskning
          </h2>

          {preview.accounts.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-medium uppercase tracking-wide text-ink-2">Swedbank-konton i filerna</h3>
              {preview.accounts.map((a) => (
                <div key={a.ref} className="flex flex-wrap items-center gap-2 text-sm">
                  <span>
                    {a.product || "Okänd produkt"} <span className="font-mono text-xs">{a.ref}</span> <span className="text-ink-2">({a.rows} rader)</span> →
                  </span>
                  <select
                    aria-label={`Konto för ${a.ref}`}
                    value={String(choices[a.ref] ?? "")}
                    onChange={(e) => {
                      const v = e.target.value;
                      const next = { ...choices, [a.ref]: v === "" || v === "new" ? (v as Choice) : Number(v) };
                      setChoices(next);
                      runPreview(files, next);
                    }}
                    className={cn("h-8 rounded-md border bg-card px-2", choices[a.ref] === "" ? "border-caution/40 bg-caution-soft" : "border-hairline")}
                  >
                    <option value="">Välj konto…</option>
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id} disabled={!!acc.accountRef && acc.accountRef !== a.ref}>
                        {acc.name}
                        {acc.accountRef ? ` (${acc.accountRef})` : ""}
                      </option>
                    ))}
                    <option value="new">+ Nytt konto</option>
                  </select>
                  {a.resolvedBy === "bound" && <span className="text-xs text-ink-2">känt kontonummer</span>}
                  {a.resolvedBy === "hint" && <span className="text-xs text-ink-2">förslag utifrån produkt</span>}
                </div>
              ))}
            </div>
          )}

          <FileTable batch={preview} accounts={accounts} />

          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={confirm}
              disabled={busy || toImport.length === 0 || unchosen.length > 0}
              className="h-9 rounded-[10px] border-0 bg-accent px-4 text-[13px] font-semibold text-white hover:bg-accent-hover"
            >
              {toImport.length === 0 ? "Inget nytt att importera" : `Importera ${toImport.length} ${toImport.length === 1 ? "fil" : "filer"}`}
            </Button>
            <Button onClick={onCancel} className="h-9 rounded-[10px] border-0 bg-card-inset px-4 text-[13px] font-medium text-ink hover:bg-segment">
              Avbryt
            </Button>
            {unchosen.length > 0 && <span className="text-sm text-caution-text">Välj konto ovan först.</span>}
          </div>
        </Card>
      )}

      {done && (
        <Card className="space-y-3" aria-labelledby="done-title">
          <h2 id="done-title" className="flex items-center gap-2 text-base font-semibold text-positive-text">
            <CircleCheck className="size-4" /> Importerat
          </h2>
          <FileTable batch={done} accounts={accounts} />
          {suggestions.length > 0 && (
            <p className="rounded-lg border border-hairline bg-card p-3 text-sm">
              Förslag på återkommande inkomst: {suggestions.map((s) => `${s.name} ${formatSek(s.amount)} den ${s.dayOfMonth}:e på ${s.accountName}`).join(", ")}. Bekräfta under{" "}
              <span className="font-medium">Inställningar</span>.
            </p>
          )}
        </Card>
      )}
    </>
  );
}
