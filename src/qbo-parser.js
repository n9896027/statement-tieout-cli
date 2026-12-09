/**
 * Zero-dependency OFX 1.x (SGML) and OFX 2.x (XML) .qbo Web Connect parser.
 * Extracts statement transactions, ledger balance, date range, check numbers, and FITIDs.
 */

import { parseCents } from "./cents.js";

function extractTagValue(block, tagName) {
  // XML closed tag: <TAG>value</TAG>
  const xmlRegex = new RegExp(`<${tagName}>([^<]*)</${tagName}>`, "i");
  const xmlMatch = block.match(xmlRegex);
  if (xmlMatch) {
    return xmlMatch[1].trim();
  }
  // OFX 1.x SGML unclosed tag: <TAG>value\n
  const sgmlRegex = new RegExp(`<${tagName}>([^<\\r\\n]+)`, "i");
  const sgmlMatch = block.match(sgmlRegex);
  if (sgmlMatch) {
    return sgmlMatch[1].trim();
  }
  return null;
}

function normalizeOfxDate(raw) {
  if (!raw) return "";
  const m = raw.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return raw;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function parseQboStatement(text) {
  const clean = text.replace(/^\uFEFF/, "");
  if (!/<OFX[\s>]/i.test(clean) && !/<STMTTRN>/i.test(clean)) {
    throw new Error("Input does not look like a valid OFX/QBO statement file.");
  }

  const parseWarnings = [];
  const metadata = {};

  const acctId = extractTagValue(clean, "ACCTID");
  const bankId = extractTagValue(clean, "BANKID");
  const acctType = extractTagValue(clean, "ACCTTYPE");
  const dtStart = extractTagValue(clean, "DTSTART");
  const dtEnd = extractTagValue(clean, "DTEND");
  const curDef = extractTagValue(clean, "CURDEF");

  if (acctId) metadata.accountId = acctId;
  if (bankId) metadata.bankId = bankId;
  if (acctType) metadata.accountType = acctType;
  if (curDef) metadata.currency = curDef;
  if (dtStart) metadata.periodStart = normalizeOfxDate(dtStart);
  if (dtEnd) metadata.periodEnd = normalizeOfxDate(dtEnd);

  // Extract LEDGERBAL -> BALAMT (ending statement balance in OFX/QBO)
  let endingBalanceCents = null;
  const ledgerBalMatch = clean.match(/<LEDGERBAL>([\s\S]*?)<\/LEDGERBAL>/i);
  if (ledgerBalMatch) {
    const balAmt = extractTagValue(ledgerBalMatch[1], "BALAMT");
    if (balAmt !== null) {
      endingBalanceCents = parseCents(balAmt);
    }
  } else {
    // OFX 1.x SGML fallback without closing </LEDGERBAL>
    const sgmlLedger = clean.match(/<LEDGERBAL>([\s\S]{0,240})/i);
    if (sgmlLedger) {
      const balAmt = extractTagValue(sgmlLedger[1], "BALAMT");
      if (balAmt !== null) {
        endingBalanceCents = parseCents(balAmt);
      }
    }
  }

  // Optional custom beginning balance comment in QBO header, e.g. BEGINNING_BALANCE:1234.56
  let beginningBalanceCents = null;
  const beginHeader = clean.match(/^(?:BEGINNING_BALANCE|OPENING_BALANCE)\s*:\s*([^\r\n]+)/im);
  if (beginHeader) {
    beginningBalanceCents = parseCents(beginHeader[1]);
  }

  // Parse all <STMTTRN>...</STMTTRN> blocks (or SGML blocks until next <STMTTRN> or </BANKTRANLIST>)
  const transactions = [];
  const blockRegex = /<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi;
  let match;
  while ((match = blockRegex.exec(clean)) !== null) {
    const block = match[1];
    const lineNumber = clean.slice(0, match.index).split(/\r?\n/).length;

    const dtPosted = normalizeOfxDate(extractTagValue(block, "DTPOSTED"));
    const trnAmtRaw = extractTagValue(block, "TRNAMT");
    const fitId = extractTagValue(block, "FITID");
    const name = extractTagValue(block, "NAME") || "";
    const memo = extractTagValue(block, "MEMO") || "";
    const checkNum = extractTagValue(block, "CHECKNUM");
    const trnType = extractTagValue(block, "TRNTYPE");

    const amountCents = parseCents(trnAmtRaw);
    if (amountCents === null) {
      parseWarnings.push({
        type: "UNPARSEABLE_AMOUNT",
        lineNumber,
        message: `Could not parse <TRNAMT> "${trnAmtRaw || ""}" at line ${lineNumber}.`,
      });
      continue;
    }

    if (!fitId) {
      parseWarnings.push({
        type: "MISSING_FITID",
        lineNumber,
        message: `Transaction at line ${lineNumber} is missing required <FITID>.`,
      });
    }

    const description =
      name && memo && memo.toLowerCase() !== name.toLowerCase()
        ? `${name} - ${memo}`
        : name || memo || trnType || "";

    transactions.push({
      rowIndex: transactions.length + 1,
      lineNumber,
      date: dtPosted,
      description,
      amountCents,
      runningBalanceCents: null,
      checkNumber: checkNum || null,
      fitId: fitId || null,
      trnType: trnType || null,
    });
  }

  return {
    format: "qbo",
    metadata,
    beginningBalanceCents,
    endingBalanceCents,
    transactions,
    parseWarnings,
  };
}
