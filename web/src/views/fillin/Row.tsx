import type { ManualDataItem } from "../../api";
import { cn } from "../../lib/cn";
import { open } from "./open";
import { DOT } from "./StatusFilter";
import { ageText, asOfText, filterOf, STATUS_WORD } from "./status";

export const INPUT: Record<ManualDataItem["input"], string> = {
  upload: "Fil att läsa in",
  amount: "Belopp och datum",
  form: "Formulär",
  fetch: "Hämta med knapp",
  login: "BankID",
  click: "Knapptryck",
  file: "Fil i projektet",
};

/** Uppgift, typ och hur ofta, senast, Fyll i; on a phone a small card. */
const COLUMNS = "@[44rem]:grid @[44rem]:grid-cols-[minmax(0,1fr)_12rem_11rem_6rem] @[44rem]:items-center @[44rem]:gap-x-4";

/**
 * One thing to fill in: what and where it comes from, what kind of input and
 * how often, when it was last given with the status as a dot (its word as
 * the label), and the way there — a blue button where it needs doing, a
 * text link elsewhere (a button on a phone). 'Välj fil' for a file.
 */
export function Row({ item: i, thisYear, action, onPick }: { item: ManualDataItem; thisYear: string; action: "button" | "link"; onPick: () => void }) {
  const word = STATUS_WORD[i.status];
  // A file is picked right here; the page's inbox then shows what it holds.
  const upload = i.input === "upload";
  const go = upload ? onPick : () => open(i.link);
  const label = upload ? "Välj fil" : "Fyll i";
  return (
    <li className={cn("flex flex-col gap-2 py-3.5", COLUMNS)} data-item={i.key}>
      <div className="min-w-0">
        <p className="text-sm font-medium">{i.title}</p>
        <p className="text-[11px] text-ink-3">
          Från: {i.source}
          {i.note && ` · ${i.note}`}
        </p>
      </div>
      <div className="text-xs">
        <span className="text-ink-2">{INPUT[i.input]}</span>
        <span className="text-ink-3 @[44rem]:block">
          <span className="@[44rem]:hidden"> · </span>
          {i.cadence}
        </span>
      </div>
      <div className="flex items-start gap-2 text-xs tabular-nums" aria-label="Senast">
        <span role="img" aria-label={word} title={word} className={cn("mt-1 size-2 shrink-0 rounded-full", DOT[filterOf(i.status)])} data-status={i.status} />
        {i.asOf ? (
          <span>
            <b className="block font-semibold">{asOfText(i.asOf, thisYear)}</b>
            <span className="block text-ink-2">
              {i.ageDays !== null && ageText(i.ageDays)}
              {i.enteredOn && i.enteredOn !== i.asOf && `${i.ageDays !== null ? " · " : ""}ifyllt ${asOfText(i.enteredOn, thisYear)}`}
            </span>
          </span>
        ) : (
          <span className="text-ink-2">{word.toLocaleLowerCase("sv")}</span>
        )}
      </div>
      <div className="@[44rem]:text-right">
        {action === "button" ? (
          <button
            type="button"
            aria-label={`${label}: ${i.title}`}
            onClick={go}
            className="h-8 w-full rounded-lg bg-accent text-[13px] font-semibold text-white hover:bg-accent-hover @[44rem]:w-[90px]"
          >
            {label}
          </button>
        ) : (
          <button
            type="button"
            aria-label={`${label}: ${i.title}`}
            onClick={go}
            className="h-8 w-full rounded-lg bg-card-inset text-[13px] font-medium text-accent hover:underline @[44rem]:h-auto @[44rem]:w-auto @[44rem]:bg-transparent"
          >
            {label}
            <span aria-hidden className="hidden @[44rem]:inline">
              {" "}
              ›
            </span>
          </button>
        )}
        {i.orByHand && (
          <button type="button" onClick={() => open(i.link)} className="mt-1.5 w-full text-center text-[11px] text-ink-2 hover:underline @[44rem]:w-auto @[44rem]:text-right">
            eller för hand
          </button>
        )}
      </div>
    </li>
  );
}
