import { useEffect, useState } from "react";
import type { ShiftDay, WorkSite } from "../../api";
import { cn } from "../../lib/cn";
import { formatShift, parseShift } from "../../lib/shiftTime";
import { hoursSum, lengthsOf, siteColor } from "../../lib/sites";

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString("sv-SE", { month: "short", year: "numeric" }).replace(".", "");
const dayLabel = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString("sv-SE", { weekday: "long", day: "numeric", month: "long" });
const tint = (color: string) => ({ background: `color-mix(in srgb, ${color} 24%, transparent)`, boxShadow: `inset 0 0 0 1.5px ${color}` });

/** Where a day was worked and for how long (null: the place's usual shift); null as a whole = a day off. */
export type DayChange = { siteId: number; minutes: number | null } | null;

/**
 * A month's calendar. With one place a click marks the day or takes it away.
 * With more, each day has its place's colour, and a click opens the day under
 * the calendar: which place, how long, or off.
 */
export function DayPicker({ month, days, sites, onSet }: { month: string; days: ShiftDay[]; sites: WorkSite[]; onSet: (date: string, change: DayChange) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [y, mo] = month.split("-").map(Number);
  const count = new Date(y, mo, 0).getDate();
  const lead = (new Date(y, mo - 1, 1).getDay() + 6) % 7; // Monday first
  const several = sites.length > 1;
  const lengths = lengthsOf(days, sites);
  const click = (date: string, on: boolean) => {
    if (several) setSelected(selected === date ? null : date);
    else onSet(date, on ? null : { siteId: sites[0]?.id ?? 0, minutes: null });
  };
  return (
    <div>
      <div className="grid w-fit grid-cols-7 gap-1 text-center text-xs" role="group" aria-label={`Arbetsdagar ${monthLabel(month)}`}>
        {["må", "ti", "on", "to", "fr", "lö", "sö"].map((d) => (
          <span key={d} className="text-ink-3">
            {d}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`e${i}`} />
        ))}
        {Array.from({ length: count }, (_, i) => {
          const date = `${month}-${String(i + 1).padStart(2, "0")}`;
          const day = days.find((d) => d.date === date);
          const site = several && day ? sites.find((s) => s.id === day.siteId) : undefined;
          return (
            <button
              key={date}
              type="button"
              aria-pressed={!!day}
              aria-label={site ? `${date} ${site.name}` : date}
              aria-expanded={several ? selected === date : undefined}
              title={site ? `${site.name}, ${formatShift(day!.minutes)}` : undefined}
              onClick={() => click(date, !!day)}
              style={site && tint(siteColor(site.color))}
              className={cn(
                "size-8 rounded-[8px] tabular-nums",
                site ? "font-semibold text-ink" : day ? "bg-accent font-semibold text-white" : "hover:bg-card-inset",
                selected === date && "outline-2 outline-offset-1 outline-ink",
              )}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      {several && selected && <DayEditor key={selected} date={selected} day={days.find((d) => d.date === selected)} sites={sites} onSet={(c) => onSet(selected, c)} />}
      {several && lengths.length > 0 && (
        <div className="mt-2 space-y-0.5 text-[12px] text-ink-2 tabular-nums" data-testid="site-legend">
          <p className="flex flex-wrap gap-x-4 gap-y-0.5">
            {sites
              .map((s) => ({ s, n: days.filter((d) => d.siteId === s.id).length }))
              .filter(({ n }) => n > 0)
              .map(({ s, n }) => (
                <span key={s.id} className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-full" style={{ background: siteColor(s.color) }} aria-hidden /> {s.name} {n} pass
                </span>
              ))}
          </p>
          <p>{hoursSum(lengths)} timmar</p>
        </div>
      )}
      <p className="mt-1 text-[11px] text-ink-3">
        {days.length} markerade. Antalet pass blir antalet markerade dagar.{several && " Klicka på en dag för att välja objekt eller ändra passtiden."}
      </p>
    </div>
  );
}

function DayEditor({ date, day, sites, onSet }: { date: string; day: ShiftDay | undefined; sites: WorkSite[]; onSet: (change: DayChange) => void }) {
  const [time, setTime] = useState(day ? formatShift(day.minutes) : "");
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setTime(day ? formatShift(day.minutes) : "");
    setBad(false);
  }, [day?.minutes, day?.siteId]);
  const site = sites.find((s) => s.id === day?.siteId);
  const saveTime = () => {
    if (!day || !site) return;
    const minutes = parseShift(time);
    setBad(minutes === null);
    if (minutes === null || minutes === day.minutes) return;
    onSet({ siteId: site.id, minutes: minutes === site.shiftMinutes ? null : minutes });
  };
  const chip = "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium";
  return (
    <div role="group" aria-label={dayLabel(date)} className="mt-3 max-w-md space-y-2 rounded-inset bg-card-inset p-3">
      <p className="text-[12px] font-semibold first-letter:uppercase">{dayLabel(date)}</p>
      <div className="flex flex-wrap items-center gap-2">
        {sites.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={day?.siteId === s.id}
            onClick={() => day?.siteId !== s.id && onSet({ siteId: s.id, minutes: null })}
            style={day?.siteId === s.id ? tint(siteColor(s.color)) : undefined}
            className={cn(chip, day?.siteId !== s.id && "bg-card hover:bg-segment")}
          >
            <span className="size-2.5 rounded-full" style={{ background: siteColor(s.color) }} aria-hidden /> {s.name}
          </button>
        ))}
        <button type="button" aria-pressed={!day} onClick={() => day && onSet(null)} className={cn(chip, day ? "bg-card hover:bg-segment" : "bg-segment")}>
          Ledig
        </button>
        {day && (
          <label className="flex items-center gap-2 text-[12px] text-ink-2">
            Passtid
            <input
              aria-label="Passtid"
              aria-invalid={bad}
              value={time}
              onChange={(e) => setTime(e.target.value)}
              onBlur={saveTime}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              className={cn("h-8 w-16 rounded-[9px] border bg-card px-2 text-right text-[13px] tabular-nums text-ink outline-none focus:border-accent", bad ? "border-alarm" : "border-neutral-bar/70")}
            />
          </label>
        )}
      </div>
      {bad && (
        <p role="alert" className="text-[11px] text-alarm">
          Skriv passtiden som 7:40.
        </p>
      )}
    </div>
  );
}
