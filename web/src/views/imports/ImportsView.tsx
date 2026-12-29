import { useCallback, useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { getJson, sendJson, type ImportCoverage, type ImportLog } from "../../api";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { notify } from "../../components/Toast";
import { FileInbox } from "../files/FileInbox";
import { ImportsHeader } from "./Header";
import { AccountCards } from "./AccountCards";
import { History } from "./history/History";

/**
 * Importer (Design v2): the next bank sync in the header, the drop zone with
 * its previews (files/FileInbox.tsx, the same as on Fyll i), a card per
 * account with how far it is imported, and the history by day with 'Ångra'
 * where it is possible.
 */
export function ImportsView({ onImported }: { onImported: () => void }) {
  // Bumped after an import or an undo: the history starts over from the top.
  const [version, setVersion] = useState(0);
  const [undoing, setUndoing] = useState<ImportLog | null>(null);
  const [coverage, setCoverage] = useState<ImportCoverage[]>([]);
  const reload = useCallback(() => {
    setVersion((v) => v + 1);
    getJson<ImportCoverage[]>("/imports/coverage").then(setCoverage, () => setCoverage([]));
  }, []);
  useEffect(reload, [reload]);

  const undo = async (h: ImportLog) => {
    setUndoing(null);
    try {
      const r = await sendJson<{ removed: number }>("DELETE", `/imports/${h.id}`, {});
      notify({
        text:
          h.source === "rent_notice"
            ? `Hyresavin ${h.filename} är borttagen.`
            : h.source === "tax_return"
              ? `${h.filename.replace(/\.pdf$/i, "")} är borttagen.`
              : `Importen av ${h.filename} är ångrad: ${r.removed} rader borttagna.`,
      });
      reload();
      onImported();
    } catch (e) {
      notify({ text: (e as Error).message });
    }
  };

  const covered = coverage.filter((c) => c.source);

  return (
    <div className="space-y-6">
      <ImportsHeader />
      <FileInbox
        onSaved={() => {
          reload();
          onImported();
        }}
      />
      {covered.length > 0 && <AccountCards coverage={covered} />}
      <History version={version} onUndo={setUndoing} />

      <Dialog open={!!undoing} onOpenChange={(o) => !o && setUndoing(null)}>
        <DialogContent aria-describedby="undo-import-desc">
          <DialogTitle>Ångra importen?</DialogTitle>
          {undoing?.undo?.ok && (
            <DialogDescription id="undo-import-desc" className="mt-2 space-y-2">
              {undoing.source === "tax_return" ? (
                <span className="block">
                  <b className="text-ink">{undoing.filename}</b>: inkomståret går tillbaka till det det var innan kvittensen lästes in, eller tas bort om det
                  var nytt. Du kan läsa in kvittensen igen efteråt.
                </span>
              ) : undoing.source === "rent_notice" ? (
                <span className="block">
                  <b className="text-ink">{undoing.filename}</b>: hyresavin tas bort, och hyrans belopp för månaden går tillbaka till det den var. Du kan importera
                  avin igen efteråt.
                </span>
              ) : (
                <span className="block">
                  <b className="text-ink">{undoing.filename}</b>: {undoing.undo.rows} rader tas bort helt, och importen försvinner ur historiken. Du kan importera filen
                  igen efteråt.
                </span>
              )}
              {undoing.undo.statement && <span className="block">Fakturan som importen lade in tas också bort. Kontots saldo ändras inte tillbaka.</span>}
            </DialogDescription>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setUndoing(null)}>
              Avbryt
            </Button>
            <Button variant="danger" onClick={() => undoing && undo(undoing)}>
              <RotateCcw /> Ångra importen
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
