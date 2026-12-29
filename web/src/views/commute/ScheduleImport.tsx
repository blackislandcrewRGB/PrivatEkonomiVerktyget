import { useState } from "react";
import { SITE_COLORS, uploadSchedule, type SchedulePreview, type ScheduleSites, type WorkSite } from "../../api";
import { notify } from "../../components/Toast";
import { cn } from "../../lib/cn";
import { formatShift } from "../../lib/shiftTime";
import { siteColor } from "../../lib/sites";
import { dm } from "../overview/format";
import { BUTTON, FIELD } from "../settings/ui";

const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString("sv-SE", { month: "long", year: "numeric" });
const list = (dates: string[]) => dates.map(dm).join(", ");

/** What a number in the schedule is here: a place there is, or a new one being typed in. */
interface Choice {
  site: number | "new" | "";
  name: string;
  distance: string;
}

/**
 * The employer's schedule before it is saved: what it adds up to, which place
 * each of its numbers is, and the days that change. Nothing is saved until
 * 'Spara'; the server then reads the file once more itself.
 */
export function ScheduleImport({ file, preview, sites, onDone, onCancel }: { file: File; preview: SchedulePreview; sites: WorkSite[]; onDone: () => void; onCancel: () => void }) {
  const [choices, setChoices] = useState<Record<string, Choice>>(() => Object.fromEntries(preview.codes.map((c) => [c.code, { site: c.suggested ?? "new", name: c.code, distance: "" }])));
  // Lön: the months whose hours don't follow the shifts yet, and those with hours typed in, which are only replaced when asked to.
  const months = preview.months.filter((m) => m.salary && m.salary.mode !== "shifts");
  const typed = months.filter((m) => m.salary!.mode === "manual" && m.salary!.hours > 0);
  const [follow, setFollow] = useState(typed.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (code: string, patch: Partial<Choice>) => setChoices((all) => ({ ...all, [code]: { ...all[code], ...patch } }));
  // A new place gets the first colour no other has, in the schedule's order.
  const free = SITE_COLORS.filter((c) => !sites.some((s) => s.color === c));
  const fresh = preview.codes.filter((c) => choices[c.code].site === "new").map((c) => c.code);
  const colorOf = (code: string) => {
    const known = sites.find((s) => s.id === choices[code].site);
    return known?.color ?? free[fresh.indexOf(code)] ?? "blue";
  };

  const save = async () => {
    const where: ScheduleSites = {};
    for (const { code } of preview.codes) {
      const c = choices[code];
      if (typeof c.site === "number") {
        where[code] = c.site;
        continue;
      }
      const kmPerShift = c.distance.trim() === "" ? NaN : Number(c.distance.replace(/\s/g, "").replace(",", "."));
      if (!c.name.trim()) return setError(`Skriv ett namn för ${code}.`);
      if (!Number.isFinite(kmPerShift)) return setError(`Skriv sträckan tur och retur till ${c.name.trim()} i km.`);
      where[code] = { name: c.name.trim(), color: colorOf(code), kmPerShift };
    }
    setBusy(true);
    setError(null);
    try {
      await uploadSchedule(file, where, follow ? months.map((m) => m.month) : []);
      notify({ text: `Schemat för ${preview.months.map((m) => monthName(m.month)).join(" och ")} är sparat.` });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <section aria-label="Läs in schema" className="mx-4 mb-4 space-y-3 rounded-inset bg-card-inset p-4 text-[13px] sm:mx-5">
      <div>
        <h3 className="font-semibold">
          Schema för {preview.months.map((m) => monthName(m.month)).join(" och ")}: {preview.months.reduce((a, m) => a + m.shifts, 0)} pass, {formatShift(preview.minutes)} timmar
        </h3>
        <p className="text-[11px] text-ink-2">Passen stämmer med schemats egen summa. Inget är sparat än. Namn, anställningsnummer och själva filen sparas aldrig.</p>
      </div>

      <ul className="space-y-2.5" aria-label="Schemats objekt">
        {preview.codes.map((c) => {
          const choice = choices[c.code];
          const known = sites.find((s) => s.id === choice.site);
          return (
            <li key={c.code} className="flex flex-wrap items-end gap-x-3 gap-y-2">
              <span className="flex min-w-44 items-center gap-2 self-center tabular-nums">
                <span className="size-3 shrink-0 rounded-full" style={{ background: siteColor(colorOf(c.code)) }} aria-hidden />
                <span>
                  <b className="font-semibold">{c.code}</b> · {c.shifts} pass à {formatShift(c.minutes)}
                </span>
              </span>
              <label className="grid gap-1">
                <span className="text-[11px] text-ink-2">Objekt</span>
                <select
                  aria-label={`Objekt för ${c.code}`}
                  className={FIELD}
                  value={String(choice.site)}
                  onChange={(e) => set(c.code, { site: e.target.value === "new" ? "new" : Number(e.target.value) })}
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                  <option value="new">Nytt objekt</option>
                </select>
              </label>
              {choice.site === "new" && (
                <>
                  <label className="grid w-32 gap-1">
                    <span className="text-[11px] text-ink-2">Namn</span>
                    <input aria-label={`Namn för ${c.code}`} className={FIELD} maxLength={40} value={choice.name} onChange={(e) => set(c.code, { name: e.target.value })} />
                  </label>
                  <label className="grid w-40 gap-1">
                    <span className="text-[11px] text-ink-2">Sträcka, tur och retur (km)</span>
                    <input
                      aria-label={`Sträcka för ${c.code}`}
                      inputMode="decimal"
                      placeholder="31,5"
                      className={cn(FIELD, "text-right tabular-nums")}
                      value={choice.distance}
                      onChange={(e) => set(c.code, { distance: e.target.value })}
                    />
                  </label>
                </>
              )}
              {known?.code && known.code !== c.code && (
                <p className="w-full text-[12px] text-caution-text">
                  {known.name} har nummer {known.code} i dag. Sparar du byts det till {c.code}.
                </p>
              )}
            </li>
          );
        })}
      </ul>

      {preview.months.map((m) => (
        <div key={m.month} className="space-y-0.5 text-[12px] text-ink-2">
          {m.added.length + m.removed.length + m.changed.length === 0 && <p>Samma pass som redan är inlagda.</p>}
          {m.added.length > 0 && <p>Markeras: {list(m.added)}</p>}
          {m.removed.length > 0 && <p className="text-caution-text">Avmarkeras, finns inte i schemat: {list(m.removed)}</p>}
          {m.changed.length > 0 && (
            <p className="text-caution-text">
              Får schemats objekt och passtid: {m.changed.map((d) => dm(d.date) + (d.from === d.to ? "" : ` (${formatShift(d.from)} → ${formatShift(d.to)})`)).join(", ")}
            </p>
          )}
          {m.sick.length > 0 && <p>Sjuk hela passet, lämnas omarkerat: {list(m.sick)}</p>}
        </div>
      ))}

      {months.length > 0 && (
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          <span>
            Räkna timmarna i Lön från passen
            <span className="block text-[11px] text-ink-2">
              {typed.length > 0
                ? `Du har skrivit in ${typed.map((m) => `${m.salary!.hours.toLocaleString("sv-SE")} tim för ${monthName(m.month)}`).join(" och ")}. Kryssar du i byts de mot passens.`
                : "Då behöver du inte skriva in månadens timmar där. Semester och OB fyller du i som vanligt."}
            </span>
          </span>
        </label>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={BUTTON.blue} disabled={busy} onClick={save}>
          Spara schemat
        </button>
        <button type="button" className={BUTTON.link} onClick={onCancel}>
          Avbryt
        </button>
        {error && (
          <span role="alert" className="text-[12px] text-alarm">
            {error}
          </span>
        )}
      </div>
    </section>
  );
}
