import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { getJson, identifyFiles, type Account, type FileKind } from "../../api";
import { Card } from "../../components/Card";
import { useModules } from "../../lib/modules";
import { useIntent } from "../../shell/intents";
import { openSettings } from "../../shell/routes";
import { BankFiles } from "../imports/BankFiles";
import { CsvImport } from "../imports/CsvImport";
import { DropZone } from "../imports/DropZone";
import { NewAccount } from "../settings/NewAccount";
import { BUTTON } from "../settings/ui";
import { AvanzaFiles } from "./AvanzaFiles";
import { GroceryFile } from "./GroceryFile";
import { PayslipFiles } from "./PayslipFiles";
import { ScheduleFile } from "./ScheduleFile";

export interface FileInboxHandle {
  pick: () => void;
}
type Sorted = Record<FileKind, File[]>;

/**
 * One drop zone for every file (Fyll i and Importer): the server says what
 * each is, and it gets the preview of its own kind under the zone. Nothing is
 * saved before that preview's own button. The places a file could always be
 * left (Inställningar › Lön, Pendling, Sparande, the purchase) are still there.
 */
export const FileInbox = forwardRef<FileInboxHandle, { onSaved: () => void }>(function FileInbox({ onSaved }, ref) {
  const { modules } = useModules();
  const input = useRef<HTMLInputElement>(null);
  const pick = useCallback(() => input.current?.click(), []);
  useImperativeHandle(ref, () => ({ pick }), [pick]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const loadAccounts = useCallback(() => void getJson<Account[]>("/accounts").then(setAccounts, () => {}), []);
  useEffect(loadAccounts, [loadAccounts]);

  // `drop` tells one round from the next, so every preview starts over.
  const [drop, setDrop] = useState(0);
  const round = useRef(0);
  const [reading, setReading] = useState(0);
  const [sorted, setSorted] = useState<Sorted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [csv, setCsv] = useState<{ open: boolean; file: File | null }>({ open: false, file: null });
  const [newAccount, setNewAccount] = useState(false);
  const [createdId, setCreatedId] = useState<number | null>(null);

  const take = async (list: FileList | File[]) => {
    const files = [...list];
    if (!files.length) return;
    const mine = ++round.current;
    setReading(files.length);
    setSorted(null);
    setError(null);
    try {
      const kinds = await identifyFiles(files);
      if (mine !== round.current) return;
      const next: Sorted = { import: [], payslip: [], schedule: [], avanza: [], grocery: [], csv: [], unknown: [] };
      files.forEach((f, i) => next[kinds[i]].push(f));
      setSorted(next);
      setDrop(mine);
    } catch (e) {
      if (mine === round.current) setError((e as Error).message);
    } finally {
      if (mine === round.current) setReading(0);
    }
  };
  useIntent("imports.pickFile", pick);
  useIntent("files.dropped", (i) => void take(i.files));

  const close = (kind: FileKind, file?: File) => setSorted((s) => s && { ...s, [kind]: file ? s[kind].filter((f) => f !== file) : [] });
  const saved = () => {
    loadAccounts();
    onSaved();
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <DropZone ref={input} busy={reading > 0} fileCount={reading} onFiles={(f) => void take(f)} />
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[12px] text-ink-2">
          <span>Står din bank inte i listan?</span>
          <button type="button" className="font-medium text-accent hover:underline" onClick={() => setCsv({ open: true, file: null })}>
            Läs in en CSV från en annan bank
          </button>
          {accounts.length === 0 && (
            <button type="button" className="font-medium text-accent hover:underline" onClick={() => setNewAccount(true)}>
              Du har inga konton än: skapa ett
            </button>
          )}
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
          {error}
        </p>
      )}

      {sorted && (
        <>
          {sorted.unknown.length > 0 && <Unknown files={sorted.unknown} onClose={() => close("unknown")} />}
          {sorted.payslip.length > 0 &&
            (modules.salary ? (
              <PayslipFiles key={`p${drop}`} files={sorted.payslip} onSaved={saved} onClose={() => close("payslip")} />
            ) : (
              <ModuleNote what="en lönespec" module="Lön" />
            ))}
          {modules.commute || !sorted.schedule.length ? (
            sorted.schedule.map((f, i) => <ScheduleFile key={`s${drop}-${i}-${f.name}`} file={f} onSaved={saved} onClose={() => close("schedule", f)} />)
          ) : (
            <ModuleNote what="ett arbetsschema" module="Pendling & bränsle" />
          )}
          {sorted.import.length > 0 && <BankFiles key={`b${drop}`} files={sorted.import} accounts={accounts} onDone={saved} onCancel={() => close("import")} />}
          {sorted.avanza.length > 0 && <AvanzaFiles key={`a${drop}`} files={sorted.avanza} onSaved={saved} onClose={() => close("avanza")} />}
          {sorted.grocery.map((f, i) => (
            <GroceryFile key={`g${drop}-${i}-${f.name}`} file={f} onSaved={saved} onClose={() => close("grocery", f)} />
          ))}
          {sorted.csv.map((f) => (
            <Card key={`c${drop}-${f.name}`} className="flex flex-wrap items-center gap-3 text-[13px]" aria-label={f.name}>
              <p className="min-w-0 flex-1 basis-64">
                <b className="font-semibold">{f.name}</b> är en tabell från en bank verktyget inte känner igen. Säg vilka kolumner som är datum, text och belopp, så minns det till
                nästa gång.
              </p>
              <button type="button" className={BUTTON.blue} onClick={() => setCsv({ open: true, file: f })}>
                Välj kolumner
              </button>
              <button type="button" className={BUTTON.link} onClick={() => close("csv", f)}>
                Stäng
              </button>
            </Card>
          ))}
        </>
      )}

      <CsvImport
        open={csv.open}
        onOpenChange={(open) => setCsv((c) => ({ ...c, open }))}
        accounts={accounts}
        preferAccountId={createdId}
        initialFile={csv.file}
        onNewAccount={() => setNewAccount(true)}
        onImported={() => {
          if (csv.file) close("csv", csv.file);
          saved();
        }}
      />
      <NewAccount
        open={newAccount}
        onOpenChange={setNewAccount}
        onCreated={(a) => {
          setCreatedId(a.id);
          saved();
        }}
      />
    </div>
  );
});

function Unknown({ files, onClose }: { files: File[]; onClose: () => void }) {
  return (
    <Card role="alert" aria-label="Filer som inte känns igen" className="space-y-1.5 border-l-4 border-caution text-[13px]">
      <p className="flex items-center gap-2 font-semibold">
        <TriangleAlert className="size-4 text-caution-text" aria-hidden /> Känner inte igen {files.map((f) => f.name).join(", ")}
      </p>
      <p className="text-ink-2">
        Inget är sparat. Foton går inte att läsa, bara filer med text i. Har du laddat ner fel fil? Raderna på Fyll i säger vilken fil som behövs och var du hämtar den. Tankkvitton
        skrivs in för hand under När du tankat.
      </p>
      <button type="button" className={BUTTON.link} onClick={onClose}>
        Stäng
      </button>
    </Card>
  );
}

function ModuleNote({ what, module }: { what: string; module: string }) {
  return (
    <Card className="flex flex-wrap items-center gap-3 text-[13px]">
      <p className="min-w-0 flex-1 basis-64">
        Filen är {what}, men delen {module} är avstängd. Slå på den och släpp filen igen.
      </p>
      <button type="button" className={BUTTON.blue} onClick={() => openSettings("moduler")}>
        Till Moduler
      </button>
    </Card>
  );
}
