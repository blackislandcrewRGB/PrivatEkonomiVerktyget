import { looksLikeSwedbankCsv } from "../import/swedbank.js";
import { looksLikeXlsx } from "../import/norwegianXlsx.js";
import { looksLikeNorwegianLines, looksLikeNorwegianPdf } from "../import/norwegian.js";
import { extractPdfLines, type PdfLine } from "../import/pdfText.js";
import { detectMastercardPdf } from "../import/mastercard.js";
import { looksLikeRentNotice } from "../import/rentNotice.js";
import { looksLikeTaxReturn } from "../import/taxReturn.js";
import { decodeBankText } from "../import/text.js";
import { looksLikePayslipHtml, looksLikePayslipPdf } from "../salary/hogia.js";
import { looksLikeAvanzaStatement } from "../savings/avanzaStatement.js";
import { looksLikeSchedule } from "../work/schedule.js";
import { storeOf } from "../receipts/parse.js";

/**
 * What a file is, so that one drop zone can take them all.
 *
 *   import    the bank's rows, a card invoice, a rent notice or a tax return
 *             receipt: import/importBatch.ts tells those apart
 *   payslip, schedule, avanza, grocery   read by a part of the tool of its own
 *   csv       a table from a bank not known here: its columns are chosen by hand
 *   unknown   none of these
 *
 * Read from the contents, never from the file's name. Each kind's own reader
 * still decides whether it can be saved; this only says whom to ask.
 */
export const FILE_KINDS = ["import", "payslip", "schedule", "avanza", "grocery", "csv", "unknown"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export function identifyLines(lines: PdfLine[]): FileKind {
  // A PDF of pictures: the import says how to save it with its text.
  if (lines.length === 0) return "import";
  if (looksLikeSchedule(lines)) return "schedule";
  if (looksLikePayslipPdf(lines)) return "payslip";
  if (looksLikeAvanzaStatement(lines)) return "avanza";
  // Before the food receipts: an invoice lists purchases at the same shops.
  if (looksLikeTaxReturn(lines) || looksLikeRentNotice(lines) || detectMastercardPdf(lines) || looksLikeNorwegianLines(lines)) return "import";
  const text = lines.map((l) => l.items.map((i) => i.text).join("  ")).join("\n");
  // A receipt is from one day; a bank's statement has rows from many, and the shops' names too.
  const days = new Set(text.match(/\b\d{4}-\d{2}-\d{2}\b/g));
  if (days.size <= 2 && storeOf(text)) return "grocery";
  return "unknown";
}

export async function identifyFile(bytes: Uint8Array): Promise<FileKind> {
  if (looksLikeSwedbankCsv(bytes) || looksLikeXlsx(bytes)) return "import";
  // Any PDF: that check only looks at the first bytes.
  if (looksLikeNorwegianPdf(bytes)) {
    try {
      // pdf.js takes over the bytes it is given.
      return identifyLines(await extractPdfLines(bytes.slice()));
    } catch {
      return "unknown";
    }
  }
  // Binary: a picture, a Word file.
  if (bytes.subarray(0, 4096).includes(0)) return "unknown";
  if (looksLikePayslipHtml(new TextDecoder().decode(bytes))) return "payslip";
  const table = decodeBankText(bytes.subarray(0, 4096))
    .text.split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(0, 5);
  if (!/^\s*</.test(table[0] ?? "") && table.length > 1 && [";", "\t", ","].some((d) => table.every((l) => l.split(d).length > 2))) return "csv";
  return "unknown";
}
