import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SchedulePreview, WorkSite } from "../../api";
import { DayPicker } from "./DayPicker";
import { ScheduleImport } from "./ScheduleImport";

/** Shifts at more than one place: the calendar, and the schedule read in. */

const KONTORET: WorkSite = { id: 1, name: "Kontoret", code: "5550", color: "blue", shiftMinutes: 480, kmPerShift: 40, isDefault: true };
const LAGRET: WorkSite = { id: 2, name: "Lagret", code: "5551", color: "purple", shiftMinutes: 460, kmPerShift: 30, isDefault: false };
const DAYS = [
  { date: "2027-03-02", siteId: 1, minutes: 480, km: 40 },
  { date: "2027-03-16", siteId: 2, minutes: 460, km: 30 },
];

describe("kalendern med flera objekt", () => {
  const onSet = vi.fn();
  beforeEach(() => {
    onSet.mockClear();
    render(<DayPicker month="2027-03" days={DAYS} sites={[KONTORET, LAGRET]} onSet={onSet} />);
  });
  const open = async (name: string) => {
    await userEvent.click(screen.getByRole("button", { name }));
    return screen.getByRole("group", { name: /mars$/ });
  };

  it("says how many shifts each place has and what they add up to", () => {
    expect(screen.getByTestId("site-legend")).toHaveTextContent("Kontoret 1 pass");
    expect(screen.getByTestId("site-legend")).toHaveTextContent("Lagret 1 pass");
    expect(screen.getByTestId("site-legend")).toHaveTextContent("1 × 8:00 + 1 × 7:40 = 15:40 timmar");
  });

  it("a day opens instead of being unmarked, and moves to the other place", async () => {
    const day = await open("2027-03-02 Kontoret");
    expect(onSet).not.toHaveBeenCalled();
    await userEvent.click(within(day).getByRole("button", { name: "Lagret" }));
    expect(onSet).toHaveBeenLastCalledWith("2027-03-02", { siteId: 2, minutes: null });
    await userEvent.click(within(day).getByRole("button", { name: "Ledig" }));
    expect(onSet).toHaveBeenLastCalledWith("2027-03-02", null);
  });

  it("a shift can have its own length, but not a made-up one", async () => {
    const time = within(await open("2027-03-16 Lagret")).getByLabelText("Passtid");
    await userEvent.clear(time);
    await userEvent.type(time, "8:75{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Skriv passtiden som 7:40.");
    expect(onSet).not.toHaveBeenCalled();
    await userEvent.clear(time);
    await userEvent.type(time, "8:30{Enter}");
    expect(onSet).toHaveBeenLastCalledWith("2027-03-16", { siteId: 2, minutes: 510 });
  });

  it("a day off is marked by choosing a place", async () => {
    const day = await open("2027-03-03");
    expect(within(day).queryByLabelText("Passtid")).toBeNull();
    await userEvent.click(within(day).getByRole("button", { name: "Kontoret" }));
    expect(onSet).toHaveBeenLastCalledWith("2027-03-03", { siteId: 1, minutes: null });
  });
});

describe("att läsa in schemat", () => {
  const PREVIEW: SchedulePreview = {
    minutes: 3300,
    codes: [
      { code: "5550", shifts: 4, minutes: 480, siteId: null, suggested: 1 },
      { code: "5551", shifts: 3, minutes: 460, siteId: null, suggested: null },
    ],
    months: [{ month: "2027-03", shifts: 7, minutes: 3300, days: [], added: ["2027-03-16"], removed: ["2027-03-03"], changed: [{ date: "2027-03-05", from: 600, to: 480 }], sick: ["2027-03-17"] }],
  };
  const file = new File(["%PDF"], "schema.pdf");

  it("says when a place would get another number", () => {
    render(<ScheduleImport file={file} preview={PREVIEW} sites={[{ ...KONTORET, code: "5552" }]} onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText("Kontoret har nummer 5552 i dag. Sparar du byts det till 5550.")).toBeInTheDocument();
  });

  it("shows what changes, asks for the new place's distance, and only then saves", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const onDone = vi.fn();
    render(<ScheduleImport file={file} preview={PREVIEW} sites={[{ ...KONTORET, code: null }]} onDone={onDone} onCancel={vi.fn()} />);
    expect(screen.getByRole("heading")).toHaveTextContent("Schema för mars 2027: 7 pass, 55:00 timmar");
    expect(screen.getByText("Markeras: 16/3")).toBeInTheDocument();
    expect(screen.getByText("Avmarkeras, finns inte i schemat: 3/3")).toBeInTheDocument();
    expect(screen.getByText("Sjuk hela passet, lämnas omarkerat: 17/3")).toBeInTheDocument();
    expect(screen.getByText("Får schemats objekt och passtid: 5/3 (10:00 → 8:00)")).toBeInTheDocument();
    expect(screen.getByLabelText("Objekt för 5550")).toHaveValue("1");

    await userEvent.click(screen.getByRole("button", { name: "Spara schemat" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Skriv sträckan tur och retur till 5551 i km.");
    expect(fetchMock).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText("Sträcka för 5551"), "31,5");
    await userEvent.click(screen.getByRole("button", { name: "Spara schemat" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/work-sites/schedule");
    expect(JSON.parse((init.body as FormData).get("sites") as string)).toEqual({ "5550": 1, "5551": { name: "5551", color: "purple", kmPerShift: 31.5 } });
    vi.unstubAllGlobals();
  });
});
