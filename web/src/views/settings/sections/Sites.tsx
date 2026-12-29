import { useState } from "react";
import { Plus } from "lucide-react";
import { SITE_COLORS, sendJson, type SiteColor, type WorkSite } from "../../../api";
import { notify } from "../../../components/Toast";
import { cn } from "../../../lib/cn";
import { formatShift, parseShift } from "../../../lib/shiftTime";
import { km, siteColor } from "../../../lib/sites";
import { CompactRow, Field } from "../compact";
import { sitesSummary } from "../summaries";
import { BUTTON, FIELD } from "../ui";
import type { SectionProps } from "./types";

const COLOR_NAMES: Record<SiteColor, string> = { blue: "Blå", purple: "Lila", orange: "Orange", teal: "Turkos", pink: "Rosa", green: "Grön" };

/**
 * Arbetsobjekt: the places I work, each with its shift length (the hours in
 * Lön) and distance (the km in Pendling). The page loads them, since Bil and
 * Lön show the ordinary one's.
 */
export function SitesSection({ open, onToggle, match, sites, onChanged }: SectionProps & { sites: WorkSite[]; onChanged: () => void }) {
  // The place in the form: its id, or 'new'.
  const [editing, setEditing] = useState<number | "new" | null>(null);
  if (sites.length === 0) return null;
  const s = sitesSummary(sites);
  if (!match("Arbetsobjekt", "pass", "passtid", "sträcka", s.summary, s.hint)) return null;

  const saved = () => {
    setEditing(null);
    onChanged();
  };
  const remove = async (site: WorkSite) => {
    if (!confirm(`Ta bort "${site.name}"?`)) return;
    try {
      await sendJson("DELETE", `/work-sites/${site.id}`, {});
      saved();
    } catch (e) {
      notify({ text: (e as Error).message });
    }
  };
  const unused = SITE_COLORS.find((c) => !sites.some((x) => x.color === c)) ?? "blue";

  return (
    <CompactRow id="objekt" name="Arbetsobjekt" summary={s.summary} hint={s.hint} open={open} onToggle={onToggle}>
      <div className="space-y-3">
        <p className="text-[12px] leading-snug text-ink-2">Platserna du jobbar på. Passtiden ger timmarna i Lön, och sträckan ger körningen i Pendling & bränsle och reseavdraget.</p>
        <ul className="divide-y divide-hairline text-[13px]" aria-label="Arbetsobjekt">
          {sites.map((site) => (
            <li key={site.id} data-site={site.id} className="py-2.5 first:pt-0">
              {editing === site.id ? (
                <SiteForm site={site} color={site.color} onSaved={saved} onCancel={() => setEditing(null)} />
              ) : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="size-3 shrink-0 rounded-full" style={{ background: siteColor(site.color) }} aria-hidden />
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="truncate font-semibold">{site.name}</p>
                    <p className="text-[11px] tabular-nums text-ink-2">
                      {formatShift(site.shiftMinutes)} per pass · {km(site.kmPerShift)} tur och retur
                      {site.code && site.code !== site.name && ` · ${site.code} i schemat`}
                    </p>
                    {site.isDefault && <p className="text-[11px] text-ink-3">ordinarie: pass utan angivet objekt räknas hit</p>}
                  </div>
                  <button type="button" className={BUTTON.link} aria-label={`Ändra ${site.name}`} onClick={() => setEditing(site.id)}>
                    Ändra
                  </button>
                  {!site.isDefault && (
                    <button type="button" className={BUTTON.danger} aria-label={`Ta bort ${site.name}`} onClick={() => remove(site)}>
                      Ta bort
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
          {editing === "new" && (
            <li className="py-2.5">
              <SiteForm site={null} color={unused} onSaved={saved} onCancel={() => setEditing(null)} />
            </li>
          )}
        </ul>
        {editing !== "new" && (
          <button type="button" className={BUTTON.grey} onClick={() => setEditing("new")}>
            <Plus className="size-3.5" aria-hidden /> Nytt objekt
          </button>
        )}
      </div>
    </CompactRow>
  );
}

function SiteForm({ site, color: initial, onSaved, onCancel }: { site: WorkSite | null; color: SiteColor; onSaved: () => void; onCancel: () => void }) {
  const [name, setName] = useState(site?.name ?? "");
  const [code, setCode] = useState(site?.code ?? "");
  const [color, setColor] = useState<SiteColor>(initial);
  const [time, setTime] = useState(site ? formatShift(site.shiftMinutes) : "");
  const [distance, setDistance] = useState(site ? String(site.kmPerShift).replace(".", ",") : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const shiftMinutes = parseShift(time);
    const kmPerShift = distance.trim() === "" ? NaN : Number(distance.replace(/\s/g, "").replace(",", "."));
    if (!name.trim()) return setError("Skriv ett namn.");
    if (shiftMinutes === null) return setError("Skriv passtiden som 7:40.");
    if (!Number.isFinite(kmPerShift)) return setError("Skriv sträckan i km, till exempel 31,5.");
    setBusy(true);
    setError(null);
    try {
      const body = { name: name.trim(), code: code.trim() || null, color, shiftMinutes, kmPerShift };
      if (site) await sendJson("PATCH", `/work-sites/${site.id}`, body);
      else await sendJson("POST", "/work-sites", body);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <form
      aria-label={site ? `Ändra ${site.name}` : "Nytt objekt"}
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void save();
      }}
    >
      <div className="grid gap-3 @[40rem]:grid-cols-[minmax(0,1fr)_8rem_7rem_10rem]">
        <Field label="Namn">
          <input className={FIELD} value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Nummer i schemat">
          <input className={FIELD} value={code} maxLength={20} placeholder="valfritt" onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label="Passtid (tim:min)">
          <input className={cn(FIELD, "text-right tabular-nums")} value={time} placeholder="7:40" onChange={(e) => setTime(e.target.value)} />
        </Field>
        <Field label="Sträcka, tur och retur (km)">
          <input className={cn(FIELD, "text-right tabular-nums")} inputMode="decimal" value={distance} placeholder="31,5" onChange={(e) => setDistance(e.target.value)} />
        </Field>
      </div>
      <div role="radiogroup" aria-label="Färg" className="flex flex-wrap items-center gap-2">
        {SITE_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={color === c}
            aria-label={COLOR_NAMES[c]}
            title={COLOR_NAMES[c]}
            onClick={() => setColor(c)}
            className={cn("size-7 rounded-full border-[3px] border-band outline-2 outline-transparent", color === c && "outline-ink")}
            style={{ background: siteColor(c) }}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={BUTTON.blue} disabled={busy}>
          Spara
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
    </form>
  );
}
