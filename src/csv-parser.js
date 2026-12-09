/**
 * Zero-dependency RFC-4180 CSV bank statement parser.
 * Supports quoted fields, UTF-8 BOM, dual-column Debit/Credit or single signed Amount,
 * running balances, check numbers, and optional header metadata comments.
 */

import { parseCents } from "./cents.js";

export function parseCsvRows(text) {
  const clean = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

const HEADER_MATCHERS = {
  date: /^(posting\s*date|trans(action)?\s*date|date|posted)$/i,
  description: /^(description|payee|memo|details|merchant|narrative|name)$/i,
  amount: /^(amount|net\s*amount|transaction\s*amount)$/i,
  debit: /^(debit|withdrawal|withdrawals|outflow|money\s*out|paid\s*out|charge)$/i,
  credit: /^(credit|deposit|deposits|inflow|money\s*in|paid\s*in)$/i,
  balance: /^(balance|running\s*balance|ending\s*balance|ledger\s*balance)$/i,
  checkNumber: /^(check(\s*#|(\s*no\.?)|\s*number)?|cheque(\s*number)?|ref(\s*#)?)$/i,
};

function detectColumnMap(headerRow) {
  const map = {};
  headerRow.forEach((cell, idx) => {
    const norm = cell.trim().replace(/\s+/g, " ");
    for (const [key, regex] of Object.entries(HEADER_MATCHERS)) {
      if (map[key] === undefined && regex.test(norm)) {
        map[key] = idx;
      }
    }
  });
  return map;
}

function extractMetadataLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("#")) return null;
  const match = trimmed.match(/^#\s*([A-Za-z_ ]+?)\s*:\s*(.+)$/);
  if (!match) return null;
  return { key: match[1].trim().toLowerCase(), value: match[2].trim() };
}

export function parseCsvStatement(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const metadata = {};
  const dataLines = [];
  let lineNumbers = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const meta = extractMetadataLine(line);
    if (meta) {
      metadata[meta.key] = meta.value;
      continue;
    }
    dataLines.push(line);
    lineNumbers.push(i + 1);
  }

  const parsedRows = parseCsvRows(dataLines.join("\n"));
  if (parsedRows.length === 0) {
    throw new Error("CSV statement is empty.");
  }

  // Locate header row within first 5 non-comment rows
  let headerIdx = -1;
  let colMap = {};
  for (let i = 0; i < Math.min(5, parsedRows.length); i++) {
    const candidate = detectColumnMap(parsedRows[i]);
    if (
      candidate.date !== undefined &&
      (candidate.amount !== undefined ||
        candidate.debit !== undefined ||
        candidate.credit !== undefined)
    ) {
      headerIdx = i;
      colMap = candidate;
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error(
      "Could not detect required CSV columns (need Date plus Amount or Debit/Credit)."
    );
  }

  const transactions = [];
  const parseWarnings = [];

  let beginningBalanceCents =
    metadata["beginning balance"] !== undefined
      ? parseCents(metadata["beginning balance"])
      : metadata["opening balance"] !== undefined
        ? parseCents(metadata["opening balance"])
        : null;

  let endingBalanceCents =
    metadata["ending balance"] !== undefined
      ? parseCents(metadata["ending balance"])
      : metadata["closing balance"] !== undefined
        ? parseCents(metadata["closing balance"])
        : null;

  for (let r = headerIdx + 1; r < parsedRows.length; r++) {
    const cols = parsedRows[r];
    if (cols.every((c) => !c.trim())) continue;

    const lineNumber = lineNumbers[r] || r + 1;
    const dateRaw = (cols[colMap.date] || "").trim();
    const descRaw =
      colMap.description !== undefined ? (cols[colMap.description] || "").trim() : "";
    const balanceRaw =
      colMap.balance !== undefined ? (cols[colMap.balance] || "").trim() : "";
    const checkRaw =
      colMap.checkNumber !== undefined ? (cols[colMap.checkNumber] || "").trim() : "";

    // Capture inline Beginning / Ending balance summary rows if present
    if (/^(beginning|opening)\s+balance$/i.test(descRaw) || /^(beginning|opening)\s+balance$/i.test(dateRaw)) {
      const bal = parseCents(balanceRaw) ?? parseCents(cols[colMap.amount]);
      if (bal !== null) beginningBalanceCents = bal;
      continue;
    }
    if (/^(ending|closing)\s+balance$/i.test(descRaw) || /^(ending|closing)\s+balance$/i.test(dateRaw)) {
      const bal = parseCents(balanceRaw) ?? parseCents(cols[colMap.amount]);
      if (bal !== null) endingBalanceCents = bal;
      continue;
    }

    if (cols.length < Math.max(...Object.values(colMap)) + 1) {
      parseWarnings.push({
        type: "MALFORMED_ROW_WIDTH",
        lineNumber,
        message: `Row has ${cols.length} column(s), fewer than header layout.`,
      });
    }

    let amountCents = null;
    if (colMap.amount !== undefined && cols[colMap.amount] && cols[colMap.amount].trim() !== "") {
      amountCents = parseCents(cols[colMap.amount]);
    } else {
      const debitVal =
        colMap.debit !== undefined ? parseCents(cols[colMap.debit]) : null;
      const creditVal =
        colMap.credit !== undefined ? parseCents(cols[colMap.credit]) : null;

      if (debitVal !== null && creditVal !== null && debitVal !== 0 && creditVal !== 0) {
        parseWarnings.push({
          type: "DUAL_AMOUNT_CELLS",
          lineNumber,
          message: "Both Debit and Credit columns contain non-zero values on the same row.",
        });
        amountCents = Math.abs(creditVal) - Math.abs(debitVal);
      } else if (creditVal !== null && creditVal !== 0) {
        amountCents = Math.abs(creditVal);
      } else if (debitVal !== null && debitVal !== 0) {
        amountCents = -Math.abs(debitVal);
      } else if (debitVal === 0 || creditVal === 0) {
        amountCents = 0;
      }
    }

    if (amountCents === null) {
      parseWarnings.push({
        type: "UNPARSEABLE_AMOUNT",
        lineNumber,
        message: `Could not parse transaction amount on line ${lineNumber}.`,
      });
      continue;
    }

    const runningBalanceCents = balanceRaw ? parseCents(balanceRaw) : null;
    if (balanceRaw && runningBalanceCents === null) {
      parseWarnings.push({
        type: "UNPARSEABLE_BALANCE",
        lineNumber,
        message: `Could not parse running balance "${balanceRaw}" on line ${lineNumber}.`,
      });
    }

    transactions.push({
      rowIndex: transactions.length + 1,
      lineNumber,
      date: dateRaw,
      description: descRaw,
      amountCents,
      runningBalanceCents,
      checkNumber: checkRaw || null,
      fitId: null,
    });
  }

  return {
    format: "csv",
    metadata,
    beginningBalanceCents,
    endingBalanceCents,
    transactions,
    parseWarnings,
  };
}
