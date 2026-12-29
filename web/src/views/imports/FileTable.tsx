import { Fragment, useState } from "react";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { formatSek, type Account, type BatchFileResult, type BatchResult, type ImportResult } from "../../api";
import { cn } from "../../lib/cn";
import { dayMonthYear } from "../../lib/taxReturns";
import { dm } from "../overview/format";
import { ExtraNotes, MastercardListBox, MastercardNotes, monthYear, NewRowsPreview, PossibleDuplicates, RentNoticeBox, StatementBox, TaxReturnBox } from "./importParts";

function sourceLabel(r: ImportResult): string {
  if (r.source === "rent_notice") return "Hyresavi";
  if (r.source === "tax_return") return "Deklarationskvittens";
  if (r.source === "swedbank") return "Swedbank";
  if (r.source === "mastercard") return r.format === "invoice" ? "Mastercard (faktura)" : "Mastercard (utskrift)";
  return r.format === "xlsx" ? "Norwegian (XLSX)" : "Norwegian (faktura)";
}

export function ErrorBox({ error }: { error: { message: string; details: string[] } }) {
  return (
    <div className="rounded-xl border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
      <p className="flex items-center gap-2 font-medium">
        <TriangleAlert className="size-4" /> {error.message}
      </p>
      {error.details.length > 0 && (
        <ul className="mt-1 list-disc pl-10">
          {error.details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One row per file in import order (källa, konto, period, nya, dubbletter, fel); click a row for details. */
export function FileTable({ batch, accounts }: { batch: BatchResult; accounts: Account[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const accountName = (id: number | "new" | null) => (id === "new" ? "Nytt konto" : id === null ? "–" : (accounts.find((a) => a.id === id)?.name ?? "–"));
  const okFiles = batch.files.filter((f): f is Extract<BatchFileResult, { ok: true }> => f.ok);
  const totals = {
    rowsNew: okFiles.reduce((s, f) => s + f.result.rowsNew, 0),
    pairs: okFiles.reduce((s, f) => s + f.result.transferPairs, 0),
    uncategorized: okFiles.reduce((s, f) => s + f.result.rowsUncategorized, 0),
    recategorized: okFiles.reduce((s, f) => s + f.result.recategorized, 0),
    notices: okFiles.filter((f) => f.result.source === "rent_notice" && !f.alreadyImported).length,
    receipts: okFiles.filter((f) => f.result.source === "tax_return" && !f.alreadyImported).length,
    errors: batch.files.length - okFiles.length,
  };
  const th = "whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-ink-2";
  const td = "px-3 py-2";

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-lg border border-hairline">
        <table className="w-full min-w-[760px] text-[13px]">
          <thead className="border-b border-hairline bg-band">
            <tr>
              <th className={th}>Fil</th>
              <th className={th}>Källa</th>
              <th className={th}>Konto</th>
              <th className={th}>Period</th>
              <th className={`${th} text-right`}>Nya</th>
              <th className={`${th} text-right`}>Dubbletter</th>
              <th className={`${th} text-right`}>Utan kategori</th>
              <th className={th}>Fel och notiser</th>
            </tr>
          </thead>
          <tbody>
            {batch.files.map((f) => {
              const isOpen = open === f.filename;
              if (!f.ok) {
                return (
                  <Fragment key={f.filename}>
                    <tr className="cursor-pointer border-b border-hairline bg-danger-soft/60" onClick={() => setOpen(isOpen ? null : f.filename)}>
                      <td className={td}>{f.filename}</td>
                      <td colSpan={6} className={`${td} text-danger`}>
                        {f.error}
                      </td>
                      <td className={`${td} font-medium text-danger`}>Fel</td>
                    </tr>
                    {isOpen && f.details.length > 0 && (
                      <tr>
                        <td colSpan={8} className="px-3 py-2">
                          <ErrorBox error={{ message: "Detaljer", details: f.details }} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              }
              const r = f.result;
              const receipt = r.source === "tax_return" ? r : null;
              const account =
                r.source === "tax_return"
                  ? "–"
                  : r.source === "swedbank"
                  ? r.accounts.map((a) => accountName(a.accountId)).join(", ")
                  : r.source === "rent_notice"
                    ? `${r.expense.name}${r.account ? ` · ${r.account.name}` : ""}`
                    : r.account.name;
              const notice = r.source === "rent_notice" ? r : null;
              const noRows = notice || receipt;
              return (
                <Fragment key={f.filename}>
                  <tr
                    className={cn("cursor-pointer border-b border-hairline last:border-b-0 hover:bg-band", f.alreadyImported && "text-ink-2")}
                    onClick={() => setOpen(isOpen ? null : f.filename)}
                    aria-expanded={isOpen}
                  >
                    <td className={td}>
                      <ChevronDown className={cn("mr-1 inline size-4 text-ink-2 transition-transform", !isOpen && "-rotate-90")} />
                      {f.filename}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>{sourceLabel(r)}</td>
                    <td className={td}>{account}</td>
                    <td className={`${td} whitespace-nowrap tabular-nums`}>
                      {receipt ? `inkomståret ${receipt.taxReturn.incomeYear}` : notice ? `hyra ${monthYear(notice.notice.rentMonth)}` : r.period ? `${r.period.from} – ${r.period.to}` : "–"}
                    </td>
                    <td className={`${td} text-right tabular-nums font-medium`}>{noRows ? "–" : r.rowsNew}</td>
                    <td className={`${td} text-right tabular-nums`}>{noRows ? "–" : r.rowsSkipped}</td>
                    <td className={`${td} text-right tabular-nums`}>{noRows ? "–" : r.rowsUncategorized}</td>
                    <td className={`${td} whitespace-nowrap`}>
                      {f.alreadyImported ? (
                        <span className="rounded-full bg-card-inset px-2 py-0.5 text-xs font-medium text-ink-2">Redan importerad</span>
                      ) : receipt ? (
                        receipt.taxReturn.replaces ? (
                          <span className="text-xs text-caution-text">
                            ersätter {receipt.taxReturn.replaces.source === "manual" ? "inmatat" : "inläst"} {receipt.taxReturn.incomeYear}
                            {receipt.taxReturn.replaces.submittedAt && ` (${dayMonthYear(receipt.taxReturn.replaces.submittedAt)})`}
                          </span>
                        ) : (
                          <span className="text-xs text-positive-text">
                            OK{receipt.taxReturn.submittedAt && ` · skickad ${dayMonthYear(receipt.taxReturn.submittedAt)}`}
                          </span>
                        )
                      ) : notice ? (
                        <span className={cn("text-xs", notice.notice.amount !== notice.expense.before ? "text-caution-text" : "text-positive-text")}>
                          {formatSek(notice.notice.amount)} · förfaller {dm(notice.notice.dueDate)}
                          {notice.notice.amount !== notice.expense.before && " · nytt belopp"}
                        </span>
                      ) : r.rowsNew === 0 && r.source === "norwegian" && r.format === "xlsx" && r.postedDatesAdded > 0 ? (
                        <span className="text-xs text-transfer" title="Raderna finns redan; bokföringsdagen fylls i så att köpen hamnar på rätt faktura">
                          {r.postedDatesAdded} bokföringsdagar fylls i
                        </span>
                      ) : r.source === "mastercard" && r.format === "list" && r.incomplete.length > 0 ? (
                        <span className="text-xs text-caution-text">{r.incomplete.length} ofullständig rad hoppas över</span>
                      ) : r.possibleDuplicates.length > 0 ? (
                        <span className="text-xs text-caution-text">{r.possibleDuplicates.length} möjliga dubbletter</span>
                      ) : (
                        <span className="text-xs text-positive-text">OK</span>
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-hairline">
                      <td colSpan={8} className="space-y-3 bg-band px-3 py-3">
                        {notice && <RentNoticeBox result={notice} />}
                        {receipt && <TaxReturnBox result={receipt} />}
                        {((r.source === "norwegian" && r.format === "pdf") || (r.source === "mastercard" && r.format === "invoice")) && <StatementBox result={r} />}
                        {r.source === "mastercard" && r.format === "invoice" && <MastercardNotes result={r} />}
                        {r.source === "mastercard" && r.format === "list" && <MastercardListBox result={r} />}
                        <ExtraNotes result={r} />
                        <PossibleDuplicates result={r} />
                        {r.internalTransfers > 0 && (
                          <p className="text-sm text-ink-2">
                            {r.internalTransfers} överföringar mellan egna konton, {r.transferPairs} nya par.
                          </p>
                        )}
                        <NewRowsPreview result={r} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-ink-2">
        Totalt {totals.rowsNew} nya rader, {totals.uncategorized} utan kategori, {totals.pairs} överföringar parade
        {totals.recategorized > 0 && `, ${totals.recategorized} tidigare rader fick kategori`}
        {totals.notices > 0 && `, ${totals.notices} ${totals.notices === 1 ? "hyresavi" : "hyresavier"}`}
        {totals.receipts > 0 && `, ${totals.receipts} ${totals.receipts === 1 ? "deklarationskvittens" : "deklarationskvittenser"}`}
        {totals.errors > 0 && <span className="text-danger">, {totals.errors} fil(er) med fel</span>}.
      </p>
    </div>
  );
}
