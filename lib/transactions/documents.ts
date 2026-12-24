import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import {
  formatTransactionParty,
  transactionStatusLabel,
  transactionTypeLabel,
} from "./display";
import type {
  StatementView,
  TransactionReceiptView,
  TransactionSummaryView,
} from "./view-types";

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MARGIN = 48;
const BOTTOM_MARGIN = 54;
const CONTENT_WIDTH = A4_WIDTH - MARGIN * 2;

const INK = rgb(0.1, 0.13, 0.18);
const MUTED = rgb(0.38, 0.43, 0.5);
const LINE = rgb(0.84, 0.87, 0.9);
const ACCENT = rgb(0.04, 0.45, 0.35);

function sanitizePdfText(value: string): string {
  const replaced = value
    .replace(/\u20a6/g, "NGN ")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2022/g, "*")
    .replace(/\u2026/g, "...")
    .replace(/\u00b7/g, " - ");
  let output = "";
  for (const character of replaced) {
    const code = character.codePointAt(0) ?? 0;
    if (code === 9 || code === 10) {
      output += " ";
    } else if (
      (code >= 32 && code <= 126) ||
      (code >= 160 && code <= 255)
    ) {
      output += character;
    } else {
      output += "?";
    }
  }
  return output;
}

function isoParts(iso: string | null): {
  date: string;
  time: string;
  full: string;
} {
  if (!iso) return { date: "Not available", time: "", full: "Not available" };
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { date: iso, time: "", full: iso };
  }
  const value = date.toISOString();
  return {
    date: value.slice(0, 10),
    time: value.slice(11, 19),
    full: `${value.slice(0, 10)} ${value.slice(11, 19)} UTC`,
  };
}

function formatDecimal(minor: number): string {
  const safe = Number.isFinite(minor) ? Math.trunc(minor) : 0;
  const sign = safe < 0 ? "-" : "";
  const absolute = Math.abs(safe);
  const whole = Math.floor(absolute / 100).toString();
  const fraction = (absolute % 100).toString().padStart(2, "0");
  return `${sign}${whole}.${fraction}`;
}

function formatMajor(minor: number): string {
  const safe = Number.isFinite(minor) ? Math.trunc(minor) : 0;
  const sign = safe < 0 ? "-" : "";
  const absolute = Math.abs(safe);
  const whole = Math.floor(absolute / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (absolute % 100).toString().padStart(2, "0");
  return `${sign}${whole}.${fraction}`;
}

function moneyLabel(amountMinor: number, currency: string): string {
  return `${currency} ${formatMajor(amountMinor)}`;
}

function wrapText(
  rawText: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const text = sanitizePdfText(rawText);
  if (!text) return [""];
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      if (font.widthOfTextAtSize(word, size) <= maxWidth) {
        current = word;
        continue;
      }
      let chunk = "";
      for (const character of word) {
        const next = chunk + character;
        if (font.widthOfTextAtSize(next, size) <= maxWidth) {
          chunk = next;
        } else {
          if (chunk) lines.push(chunk);
          chunk = character;
        }
      }
      current = chunk;
    }
    lines.push(current);
  }
  return lines.length > 0 ? lines : [""];
}

interface PdfFonts {
  regular: PDFFont;
  bold: PDFFont;
}

function drawText(
  page: PDFPage,
  text: string,
  x: number,
  y: number,
  options: {
    font: PDFFont;
    size: number;
    color?: ReturnType<typeof rgb>;
  },
): void {
  page.drawText(sanitizePdfText(text), {
    x,
    y,
    size: options.size,
    font: options.font,
    color: options.color ?? INK,
  });
}

function drawRightText(
  page: PDFPage,
  text: string,
  rightX: number,
  y: number,
  options: {
    font: PDFFont;
    size: number;
    color?: ReturnType<typeof rgb>;
  },
): void {
  const safe = sanitizePdfText(text);
  const width = options.font.widthOfTextAtSize(safe, options.size);
  page.drawText(safe, {
    x: rightX - width,
    y,
    size: options.size,
    font: options.font,
    color: options.color ?? INK,
  });
}

function addPage(doc: PDFDocument): PDFPage {
  return doc.addPage([A4_WIDTH, A4_HEIGHT]);
}

async function createPdf(
  title: string,
  createdAt?: string,
): Promise<{ doc: PDFDocument; fonts: PdfFonts }> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setAuthor("PaySplit");
  doc.setCreator("PaySplit");
  if (createdAt) {
    const date = new Date(createdAt);
    if (!Number.isNaN(date.getTime())) doc.setCreationDate(date);
  }
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, fonts: { regular, bold } };
}

interface DetailRow {
  label: string;
  value: string;
}

function drawDetailRow(
  page: PDFPage,
  fonts: PdfFonts,
  y: number,
  row: DetailRow,
): number {
  const labelWidth = 132;
  const valueWidth = CONTENT_WIDTH - labelWidth;
  const valueLines = wrapText(row.value, fonts.regular, 10, valueWidth);
  const height = Math.max(16, valueLines.length * 13 + 4);
  drawText(page, row.label, MARGIN, y, {
    font: fonts.bold,
    size: 9,
    color: MUTED,
  });
  valueLines.forEach((line, index) => {
    drawText(page, line, MARGIN + labelWidth, y - index * 13, {
      font: fonts.regular,
      size: 10,
    });
  });
  return y - height;
}

/**
 * Render an authoritative transaction receipt as a single-page (or overflow)
 * PDF using only the ledger-backed transaction detail.
 */
export async function renderReceiptPdf(
  receipt: TransactionReceiptView,
): Promise<Uint8Array> {
  const { transaction } = receipt;
  const { doc, fonts } = await createPdf(
    `PaySplit receipt ${transaction.reference}`,
    receipt.generatedAt,
  );
  let page = addPage(doc);
  let y = A4_HEIGHT - MARGIN;

  drawText(page, "PaySplit", MARGIN, y, {
    font: fonts.bold,
    size: 12,
    color: ACCENT,
  });
  y -= 30;
  drawText(page, "Transaction receipt", MARGIN, y, {
    font: fonts.bold,
    size: 22,
  });
  y -= 18;
  drawText(page, `Receipt reference: ${receipt.receiptNumber}`, MARGIN, y, {
    font: fonts.regular,
    size: 9,
    color: MUTED,
  });
  y -= 22;

  page.drawRectangle({
    x: MARGIN,
    y: y - 62,
    width: CONTENT_WIDTH,
    height: 62,
    color: rgb(0.96, 0.98, 0.97),
  });
  drawText(page, "Amount", MARGIN + 14, y - 20, {
    font: fonts.bold,
    size: 9,
    color: MUTED,
  });
  drawText(
    page,
    moneyLabel(transaction.amountMinor, transaction.currency),
    MARGIN + 14,
    y - 45,
    { font: fonts.bold, size: 20 },
  );
  drawRightText(
    page,
    `Status: ${transactionStatusLabel(transaction.status)}`,
    MARGIN + CONTENT_WIDTH - 14,
    y - 25,
    { font: fonts.bold, size: 11, color: ACCENT },
  );
  y -= 82;

  const rows: DetailRow[] = [
    { label: "Transaction reference", value: transaction.reference },
    { label: "Transaction type", value: transactionTypeLabel(transaction.type) },
    { label: "Status", value: transactionStatusLabel(transaction.status) },
    { label: "Date and time", value: isoParts(transaction.createdAt).full },
    { label: "Description", value: transaction.description ?? "Not provided" },
    { label: "Source", value: formatTransactionParty(transaction.source) },
    {
      label: "Destination",
      value: formatTransactionParty(transaction.destination),
    },
    {
      label: "Fees",
      value:
        transaction.feeMinor > 0
          ? moneyLabel(transaction.feeMinor, transaction.currency)
          : "None",
    },
    {
      label: "Provider reference",
      value: transaction.providerReference ?? "Not available",
    },
    {
      label: "Split rule",
      value: transaction.relatedSplitRule?.name ?? "Not applicable",
    },
    {
      label: "Split execution",
      value: transaction.relatedSplitExecution?.reference ?? "Not applicable",
    },
  ];

  for (const row of rows) {
    if (y < BOTTOM_MARGIN + 60) {
      page = addPage(doc);
      y = A4_HEIGHT - MARGIN;
    }
    y = drawDetailRow(page, fonts, y, row);
  }

  y -= 8;
  if (y < BOTTOM_MARGIN + 40) {
    page = addPage(doc);
    y = A4_HEIGHT - MARGIN;
  }
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: MARGIN + CONTENT_WIDTH, y },
    thickness: 0.75,
    color: LINE,
  });
  y -= 16;
  drawText(
    page,
    "This receipt is generated from PaySplit's authoritative transaction record.",
    MARGIN,
    y,
    { font: fonts.regular, size: 8.5, color: MUTED },
  );
  y -= 12;
  drawText(
    page,
    `Generated on ${isoParts(receipt.generatedAt).full}.`,
    MARGIN,
    y,
    { font: fonts.regular, size: 8.5, color: MUTED },
  );

  return doc.save();
}

const STATEMENT_COLUMNS: Array<{
  key: string;
  label: string;
  fraction: number;
  align?: "left" | "right";
}> = [
  { key: "date", label: "Date (UTC)", fraction: 0.115 },
  { key: "reference", label: "Reference", fraction: 0.18 },
  { key: "type", label: "Type", fraction: 0.145 },
  { key: "details", label: "Description and parties", fraction: 0.3 },
  { key: "status", label: "Status", fraction: 0.095 },
  { key: "amount", label: "Amount", fraction: 0.165, align: "right" },
];

function statementRowCells(
  transaction: TransactionSummaryView,
): Record<string, string> {
  const created = isoParts(transaction.createdAt);
  const description = transaction.description ?? transactionTypeLabel(transaction.type);
  return {
    date: `${created.date}\n${created.time ? `${created.time} UTC` : ""}`.trim(),
    reference: transaction.reference,
    type: transactionTypeLabel(transaction.type),
    details: [
      description,
      `From: ${formatTransactionParty(transaction.source)}`,
      `To: ${formatTransactionParty(transaction.destination)}`,
    ].join("\n"),
    status: transactionStatusLabel(transaction.status),
    amount: moneyLabel(transaction.amountMinor, transaction.currency),
  };
}

function drawStatementTableHeader(
  page: PDFPage,
  fonts: PdfFonts,
  y: number,
): number {
  const height = 18;
  page.drawRectangle({
    x: MARGIN,
    y: y - height,
    width: CONTENT_WIDTH,
    height,
    color: rgb(0.94, 0.96, 0.98),
  });
  let x = MARGIN;
  const size = 7.5;
  for (const column of STATEMENT_COLUMNS) {
    const width = CONTENT_WIDTH * column.fraction;
    if (column.align === "right") {
      drawRightText(page, column.label, x + width - 4, y - 12, {
        font: fonts.bold,
        size,
        color: INK,
      });
    } else {
      drawText(page, column.label, x + 4, y - 12, {
        font: fonts.bold,
        size,
        color: INK,
      });
    }
    x += width;
  }
  return y - height;
}

/**
 * Render an account statement PDF with period summary and every transaction
 * whose amount and status reconcile with the summary block.
 */
export async function renderStatementPdf(
  statement: StatementView,
): Promise<Uint8Array> {
  const { doc, fonts } = await createPdf(
    `PaySplit statement ${statement.from} to ${statement.to}`,
    statement.generatedAt,
  );
  let page = addPage(doc);
  let y = A4_HEIGHT - MARGIN;

  drawText(page, "PaySplit", MARGIN, y, {
    font: fonts.bold,
    size: 12,
    color: ACCENT,
  });
  y -= 30;
  drawText(page, "Account statement", MARGIN, y, {
    font: fonts.bold,
    size: 22,
  });
  y -= 18;
  drawText(
    page,
    `${statement.account.name} (${statement.account.email})`,
    MARGIN,
    y,
    { font: fonts.regular, size: 10 },
  );
  y -= 14;
  drawText(
    page,
    `Period: ${statement.from} to ${statement.to} (UTC)`,
    MARGIN,
    y,
    { font: fonts.regular, size: 9.5, color: MUTED },
  );
  y -= 12;
  drawText(
    page,
    `Generated on ${isoParts(statement.generatedAt).full}`,
    MARGIN,
    y,
    { font: fonts.regular, size: 9.5, color: MUTED },
  );
  y -= 26;

  page.drawRectangle({
    x: MARGIN,
    y: y - 76,
    width: CONTENT_WIDTH,
    height: 76,
    color: rgb(0.96, 0.98, 0.97),
  });
  drawText(page, "Statement summary", MARGIN + 12, y - 17, {
    font: fonts.bold,
    size: 10,
    color: ACCENT,
  });
  drawText(
    page,
    `Transactions: ${statement.summary.transactionCount}`,
    MARGIN + 12,
    y - 34,
    { font: fonts.regular, size: 9.5 },
  );
  drawText(
    page,
    `Total listed amount: ${moneyLabel(
      statement.summary.totalAmountMinor,
      statement.summary.currency,
    )}`,
    MARGIN + 12,
    y - 48,
    { font: fonts.bold, size: 10 },
  );
  drawText(
    page,
    `By type: ${statement.summary.byType
      .map(
        (row) =>
          `${transactionTypeLabel(row.type)} ${row.count} (${moneyLabel(
            row.amountMinor,
            statement.summary.currency,
          )})`,
      )
      .join("; ") || "No transactions"}`,
    MARGIN + 12,
    y - 64,
    { font: fonts.regular, size: 8, color: MUTED },
  );
  y -= 96;

  y = drawStatementTableHeader(page, fonts, y);

  if (statement.transactions.length === 0) {
    drawText(page, "No transactions in this period.", MARGIN + 4, y - 18, {
      font: fonts.regular,
      size: 9.5,
      color: MUTED,
    });
    y -= 30;
  }

  const bodySize = 7.2;
  const lineHeight = 9.2;

  for (const transaction of statement.transactions) {
    const cells = statementRowCells(transaction);
    const wrapped: Record<string, string[]> = {};
    let maxLines = 1;
    for (const column of STATEMENT_COLUMNS) {
      const width = CONTENT_WIDTH * column.fraction - 8;
      const lines = wrapText(
        cells[column.key] ?? "",
        fonts.regular,
        bodySize,
        width,
      );
      wrapped[column.key] = lines;
      maxLines = Math.max(maxLines, lines.length);
    }
    const rowHeight = maxLines * lineHeight + 8;
    if (y - rowHeight < BOTTOM_MARGIN) {
      page = addPage(doc);
      y = A4_HEIGHT - MARGIN;
      y = drawStatementTableHeader(page, fonts, y);
    }

    let x = MARGIN;
    for (const column of STATEMENT_COLUMNS) {
      const width = CONTENT_WIDTH * column.fraction;
      const lines = wrapped[column.key] ?? [];
      lines.forEach((line, index) => {
        const lineY = y - 12 - index * lineHeight;
        if (column.align === "right") {
          drawRightText(page, line, x + width - 4, lineY, {
            font: fonts.regular,
            size: bodySize,
          });
        } else {
          drawText(page, line, x + 4, lineY, {
            font: fonts.regular,
            size: bodySize,
          });
        }
      });
      x += width;
    }
    y -= rowHeight;
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: MARGIN + CONTENT_WIDTH, y },
      thickness: 0.5,
      color: LINE,
    });
  }

  if (y < BOTTOM_MARGIN + 24) {
    page = addPage(doc);
    y = A4_HEIGHT - MARGIN;
  }
  y -= 12;
  drawText(
    page,
    `Total: ${moneyLabel(
      statement.summary.totalAmountMinor,
      statement.summary.currency,
    )} across ${statement.summary.transactionCount} transaction${
      statement.summary.transactionCount === 1 ? "" : "s"
    }`,
    MARGIN,
    y,
    { font: fonts.bold, size: 9.5 },
  );

  const pages = doc.getPages();
  pages.forEach((currentPage, index) => {
    const footer = `PaySplit account statement - Page ${index + 1} of ${pages.length}`;
    const width = fonts.regular.widthOfTextAtSize(footer, 8);
    drawText(currentPage, footer, (A4_WIDTH - width) / 2, 28, {
      font: fonts.regular,
      size: 8,
      color: MUTED,
    });
  });

  return doc.save();
}

function csvCell(value: string): string {
  let safe = value;
  if (/^[=+\-@]/.test(safe)) safe = `'${safe}`;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

const CSV_HEADERS = [
  "Date",
  "Time (UTC)",
  "Reference",
  "Type",
  "Status",
  "Description",
  "Source",
  "Destination",
  "Amount (NGN)",
  "Currency",
  "Fee (NGN)",
  "Provider Reference",
  "Split Rule",
  "Split Execution",
] as const;

/**
 * Hand-written RFC 4180-style CSV statement. Rows are transactions only so
 * downstream tools can sum the Amount column and match the statement summary.
 */
export function renderStatementCsv(statement: StatementView): string {
  const lines: string[] = [CSV_HEADERS.map(csvCell).join(",")];
  for (const transaction of statement.transactions) {
    const created = isoParts(transaction.createdAt);
    const row = [
      created.date,
      created.time ? `${created.time} UTC` : "",
      transaction.reference,
      transactionTypeLabel(transaction.type),
      transactionStatusLabel(transaction.status),
      transaction.description ?? "",
      formatTransactionParty(transaction.source),
      formatTransactionParty(transaction.destination),
      formatDecimal(transaction.amountMinor),
      transaction.currency,
      formatDecimal(transaction.feeMinor),
      transaction.providerReference ?? "",
      transaction.relatedSplitRule?.name ?? "",
      transaction.relatedSplitExecution?.reference ?? "",
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function receiptFilename(reference: string): string {
  const safe = reference.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return `paysplit-receipt-${safe || "transaction"}.pdf`;
}

export function statementFilename(
  from: string,
  to: string,
  format: "csv" | "pdf",
): string {
  return `paysplit-statement-${from}-to-${to}.${format}`;
}
