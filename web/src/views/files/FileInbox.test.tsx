import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "../../components/ui/tooltip";
import { resetModules } from "../../lib/modules";
import { requestIntent } from "../../shell/intents";
import { WindowDrop } from "../../shell/WindowDrop";
import { callsTo, mockApi } from "../../../test/api";
import { FileInbox } from "./FileInbox";

/**
 * One drop zone for every file: each gets the preview of its own kind, and
 * nothing is saved before that preview's button.
 */

const pdf = (name: string) => new File(["%PDF"], name, { type: "application/pdf" });
const input = () => document.querySelector('input[type="file"]') as HTMLInputElement;
const plain = (el: HTMLElement) => (el.textContent ?? "").replace(/\s/g, " ");
let saved = 0;
const show = () =>
  render(
    <TooltipProvider>
      <FileInbox onSaved={() => saved++} />
    </TooltipProvider>,
  );
const isDry = (init: RequestInit) => (init.body as FormData).get("dryRun") === "1";

beforeEach(() => {
  saved = 0;
  resetModules({ salary: true, commute: true }, true);
});

const SLIP = { filename: "a.pdf", status: "new", payDate: "2026-09-25", unknownCodes: [], slip: { workMonth: "2026-08", gross: 3_100_000, net: 2_400_000, hoursWorked: 150 } };
const SCHEDULE = {
  minutes: 960,
  codes: [{ code: "5550", shifts: 2, minutes: 480, siteId: 1, suggested: 1 }],
  months: [{ month: "2026-10", shifts: 2, minutes: 960, days: [], added: ["2026-10-01", "2026-10-02"], removed: [], changed: [], sick: [], salary: { mode: "none", hours: 0 } }],
};
const SITES = [{ id: 1, name: "Ordinarie", color: "blue", shiftMinutes: 480, kmPerShift: 40, code: "5550", isDefault: true }];

describe("the file inbox", () => {
  it("a payslip is shown with what it says and changes, and saved on its button; one already read is left out", async () => {
    const fetchMock = mockApi({
      "/accounts": [],
      "POST /files/identify": { kinds: ["payslip", "payslip"] },
      "POST /salary/payslips": (_: string, init: RequestInit) => ({
        results: isDry(init) ? [SLIP, { ...SLIP, filename: "b.pdf", payDate: "2026-08-25", status: "exists" }] : [SLIP],
        changed: isDry(init) ? [{ month: "2026-08", changes: [{ field: "monthlySalary", from: 2_900_000, to: 3_000_000 }] }] : [],
      }),
    });
    show();
    await userEvent.upload(input(), [pdf("a.pdf"), pdf("b.pdf")]);
    const card = await screen.findByRole("region", { name: "Lönespecar" });
    await within(card).findByText("Utbetald 25 sep 2026");
    expect(plain(card)).toContain("arbete i augusti 2026 · brutto 31 000 kr · netto 24 000 kr");
    expect(plain(card)).toContain("Redan inläst");
    expect(plain(card)).toContain("Månadslön (011) 29 000 kr → 30 000 kr");
    expect(saved).toBe(0);
    await userEvent.click(within(card).getByRole("button", { name: "Spara lönespecen" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Lönespecen för 25 sep 2026 är inläst.");
    const sent = fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/salary/payslips")).at(-1)![1]!.body as FormData;
    expect(sent.getAll("files").map((f) => (f as File).name)).toEqual(["a.pdf"]);
    expect(saved).toBe(1);
  });

  it("the schedule fills in the hours in Lön too, unless there are some typed in", async () => {
    let salary: { mode: string; hours: number } = { mode: "none", hours: 0 };
    const sent: (string | null)[] = [];
    mockApi({
      "/accounts": [],
      "/work-sites": SITES,
      "POST /files/identify": { kinds: ["schedule"] },
      "POST /work-sites/schedule": (_: string, init: RequestInit) => {
        const body = init.body as FormData;
        if (body.get("sites")) sent.push(body.get("hoursFor") as string | null);
        return { ...SCHEDULE, months: [{ ...SCHEDULE.months[0], salary }] };
      },
    });
    show();
    await userEvent.upload(input(), [pdf("schema.pdf")]);
    expect(await screen.findByRole("checkbox", { name: /Räkna timmarna i Lön från passen/ })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Spara schemat" }));
    await screen.findByText("Schemat är inläst.");
    salary = { mode: "manual", hours: 140 };
    await userEvent.upload(input(), [pdf("schema.pdf")]);
    const box = await screen.findByRole("checkbox", { name: /Du har skrivit in 140 tim för oktober 2026/ });
    expect(box).not.toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Spara schemat" }));
    await waitFor(() => expect(sent).toEqual(["2026-10", null]));
  });

  it("several kinds at once, each with its own; one not recognised says what to do, a part switched off how to switch it on", async () => {
    resetModules({ salary: false, commute: true }, true);
    const fetchMock = mockApi({
      "/accounts": [],
      "POST /files/identify": { kinds: ["avanza", "unknown", "payslip", "csv"] },
      "POST /savings/avanza-statements": [
        {
          id: 1,
          account: "isk",
          periodFrom: "2025-01-01",
          periodTo: "2025-12-31",
          openingOre: 0,
          closingOre: 0,
          movements: 4,
          depositedOre: 2_000_000,
          withdrawnOre: 0,
          replaces: true,
        },
      ],
    });
    show();
    await userEvent.upload(input(), [pdf("besked.pdf"), pdf("foto.pdf"), pdf("spec.pdf"), new File(["a;b;c"], "annan.csv")], { applyAccept: false });
    const avanza = await screen.findByRole("region", { name: "Kontobesked från Avanza" });
    await within(avanza).findByText("ISK 2025-01-01 – 2025-12-31");
    expect(plain(avanza)).toContain("4 händelser · insatt 20 000 kr");
    expect(plain(avanza)).toContain("Ersätter det som är inläst för perioden");
    expect(screen.getByRole("alert")).toHaveTextContent("Känner inte igen foto.pdf");
    expect(screen.getByText(/delen Lön är avstängd/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Välj kolumner" })).toBeInTheDocument();
    expect(callsTo(fetchMock, "POST", "/salary/payslips")).toHaveLength(0);
  });

  it("a food receipt is tied to the purchase of the same amount", async () => {
    const purchase = {
      id: 9,
      bookingDate: "2026-09-12",
      transactionDate: "2026-09-11",
      descriptionClean: "WILLYS EXEMPELSTAD",
      amountOre: 1590,
      matchesTotal: true,
      hasReceipt: false,
    };
    const fetchMock = mockApi({
      "/accounts": [],
      "POST /files/identify": { kinds: ["grocery"] },
      "POST /receipts/parse": {
        store: "willys",
        storeArea: null,
        receiptDate: "2026-09-11",
        purchaseDate: "2026-09-11",
        purchaseTime: null,
        totalOre: 1590,
        sumOre: 1590,
        balances: true,
        statedItemCount: 1,
        source: "pdf",
        rawText: "x",
        lines: [{ kind: "item", name: "MJÖLK", totalOre: 1590, quantityMilli: null, unit: null, unitPriceOre: null }],
        transaction: null,
        candidates: [purchase],
      },
      "POST /receipts": { id: 1 },
    });
    show();
    await userEvent.upload(input(), [pdf("kvitto.pdf")]);
    expect(await screen.findByRole("radio", { name: /WILLYS EXEMPELSTAD/ })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Granska varorna" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Spara/ }));
    await waitFor(() => expect(callsTo(fetchMock, "POST", "/receipts").at(-1)?.[1]).toMatchObject({ transactionId: 9 }));
    expect(await screen.findByText(/är inlagt på köpet/)).toBeInTheDocument();
  });

  it("a file dropped anywhere goes to Fyll i; a zone that took it itself keeps it", async () => {
    window.history.replaceState(null, "", "/lon");
    const fetchMock = mockApi({ "/accounts": [], "POST /files/identify": { kinds: ["unknown"] } });
    render(
      <TooltipProvider>
        <div data-testid="own" onDrop={(e) => e.preventDefault()} />
        <FileInbox onSaved={() => {}} />
        <WindowDrop view="salary" />
      </TooltipProvider>,
    );
    const dataTransfer = { types: ["Files"], files: [pdf("x.pdf")] };
    fireEvent.drop(screen.getByTestId("own"), { dataTransfer });
    expect(window.location.pathname).toBe("/lon");
    fireEvent.drop(document.body, { dataTransfer });
    expect(window.location.pathname).toBe("/fyll-i");
    await screen.findByText(/Känner inte igen x.pdf/);
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("identify"))).toHaveLength(1);
    window.history.replaceState(null, "", "/");
  });

  it("only the latest drop counts", async () => {
    mockApi({ "/accounts": [], "POST /files/identify": (_: string, init: RequestInit) => ({ kinds: (init.body as FormData).getAll("files").map(() => "unknown") }) });
    show();
    act(() => requestIntent({ kind: "files.dropped", files: [pdf("forst.pdf")] }));
    await screen.findByText(/forst.pdf/);
    act(() => requestIntent({ kind: "files.dropped", files: [pdf("sedan.pdf")] }));
    await screen.findByText(/sedan.pdf/);
    expect(screen.queryByText(/forst.pdf/)).toBeNull();
  });
});
