import { useEffect, useMemo, useState } from "react";
import { parseReceiptPdf, RECEIPT_STORE_NAMES, shortDate, type ParsedReceipt } from "../../api";
import { ReceiptDialog } from "../receipts/ReceiptDialog";
import { openTransactions } from "../../shell/openTransactions";
import { kr } from "../overview/format";
import { FileCard, SavedCard } from "./FileCard";

/**
 * A food receipt: which purchase it belongs to (the same amount within a few
 * days), then its rows to look over in the dialog the purchase itself has.
 */
export function GroceryFile({ file, onSaved, onClose }: { file: File; onSaved: () => void; onClose: () => void }) {
  const [parsed, setParsed] = useState<ParsedReceipt | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    parseReceiptPdf(file, null).then(
      (p) => {
        setParsed(p);
        setPicked(p.candidates?.[0]?.id ?? null);
      },
      (e) => setError((e as Error).message),
    );
  }, [file]);
  const purchases = parsed?.candidates ?? [];
  const purchase = purchases.find((p) => p.id === picked) ?? null;
  // Kept between renders: the dialog starts its rows over when it changes.
  const receipt = useMemo(() => parsed && purchase && { ...parsed, transaction: purchase }, [parsed, purchase]);
  if (saved && parsed)
    return <SavedCard text={`Kvittot från ${RECEIPT_STORE_NAMES[parsed.store]} är inlagt på köpet.`} show="Visa Transaktioner" onShow={() => openTransactions({})} />;
  if (!parsed) return <FileCard title="Matkvitto" error={error} onClose={onClose} />;
  const total = parsed.totalOre ?? parsed.sumOre;
  return (
    <>
      <FileCard
        title={`Matkvitto från ${RECEIPT_STORE_NAMES[parsed.store]}`}
        onClose={onClose}
        save={purchase ? { label: "Granska varorna", run: () => setOpen(true) } : undefined}
      >
        <p className="text-ink-2">{[parsed.purchaseDate && shortDate(parsed.purchaseDate), kr(total), `${parsed.lines.length} rader`].filter(Boolean).join(" · ")}</p>
        {purchases.length === 0 ? (
          <p className="text-caution-text">
            Hittar inget köp på {kr(total)} de dagarna som saknar kvitto. Är köpet inte hämtat från banken än? Du kan också lägga in kvittot på köpet i Transaktioner.
          </p>
        ) : (
          <fieldset className="space-y-1">
            <legend className="mb-1 text-[12px] text-ink-2">{purchases.length === 1 ? "Hör till köpet" : "Vilket köp hör det till?"}</legend>
            {purchases.map((p) => (
              <label key={p.id} className="flex items-center gap-2">
                <input type="radio" name={`purchase-${file.name}`} checked={picked === p.id} onChange={() => setPicked(p.id)} />
                <span>
                  {shortDate(p.transactionDate ?? p.bookingDate)} {p.descriptionClean} · {kr(p.amountOre)}
                </span>
              </label>
            ))}
          </fieldset>
        )}
      </FileCard>
      <ReceiptDialog
        open={open}
        parsed={receipt}
        transactionId={purchase?.id ?? null}
        onOpenChange={setOpen}
        onSaved={() => {
          setOpen(false);
          setSaved(true);
          onSaved();
        }}
      />
    </>
  );
}
