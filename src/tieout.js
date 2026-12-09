/**
 * Core statement tie-out engine.
 * Verifies Beginning + Credits - Debits == Ending in exact integer cents,
 * localizes running-balance breaks, classifies likely OCR/fee causes,
 * and flags duplicate rows, duplicate FITIDs, check gaps, and date reversals.
 */

import { formatCents } from "./cents.js";

function parseSortableDate(dateStr) {
  if (!dateStr) return null;
  const iso = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    return Number(`${iso[1]}${iso[2]}${iso[3]}`);
  }
  const us = dateStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (us) {
    const year = us[3].length === 2 ? `20${us[3]}` : us[3];
    const month = us[1].padStart(2, "0");
    const day = us[2].padStart(2, "0");
    return Number(`${year}${month}${day}`);
  }
  return null;
}

function normalizeDescription(desc) {
  return String(desc || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[^a-z0-9 ]/g, "")
    .trim();
}

function classifyDelta(deltaCents, txAmountCents) {
  // delta = actualRunningBalance - expectedRunningBalance
  if (deltaCents === -2 * txAmountCents && txAmountCents !== 0) {
    return {
      code: "SIGN_FLIPPED",
      explanation: `Signed amount looks reversed (off by 2x ${formatCents(Math.abs(txAmountCents))}).`,
    };
  }
  if (deltaCents === -txAmountCents && txAmountCents !== 0) {
    return {
      code: "DUPLICATE_OR_EXCLUDED_ROW",
      explanation: `Running balance did not move by ${formatCents(txAmountCents)}; row may be duplicated or already rolled into an adjacent line.`,
    };
  }
  const absDelta = Math.abs(deltaCents);
  const absAmt = Math.abs(txAmountCents);
  // Check 10x or 100x decimal shift (e.g. $12.34 read as $123.40 -> diff = 9 * 1234 = 11106)
  if (
    absAmt > 0 &&
    (absDelta === absAmt * 9 ||
      absDelta === absAmt * 99 ||
      absDelta * 10 === absAmt * 9 ||
      absDelta * 100 === absAmt * 99)
  ) {
    return {
      code: "OCR_DECIMAL_SHIFT",
      explanation: "Discrepancy matches a 10x/100x decimal-point shift typical of scanned OCR.",
    };
  }
  return {
    code: "RUNNING_BALANCE_BREAK",
    explanation: `Expected running balance differs by ${formatCents(deltaCents, { showPlus: true })}; check for a misread digit, shifted column, or missing fee line.`,
  };
}

export function reconcileStatement(parsed, options = {}) {
  const transactions = parsed.transactions || [];
  const findings = [];

  for (const w of parsed.parseWarnings || []) {
    findings.push({
      severity: "warning",
      code: w.type,
      lineNumber: w.lineNumber,
      message: w.message,
    });
  }

  let totalCreditsCents = 0;
  let totalDebitsCents = 0;
  for (const tx of transactions) {
    if (tx.amountCents > 0) {
      totalCreditsCents += tx.amountCents;
    } else if (tx.amountCents < 0) {
      totalDebitsCents += Math.abs(tx.amountCents);
    }
  }
  const netActivityCents = totalCreditsCents - totalDebitsCents;

  // Determine beginning and ending balances (CLI overrides -> parsed metadata -> inferred from running balances)
  let beginningBalanceCents =
    options.beginningBalanceCents !== undefined && options.beginningBalanceCents !== null
      ? options.beginningBalanceCents
      : parsed.beginningBalanceCents;

  let endingBalanceCents =
    options.endingBalanceCents !== undefined && options.endingBalanceCents !== null
      ? options.endingBalanceCents
      : parsed.endingBalanceCents;

  let beginningSource =
    options.beginningBalanceCents !== undefined && options.beginningBalanceCents !== null
      ? "cli"
      : parsed.beginningBalanceCents !== null
        ? "statement"
        : "none";

  let endingSource =
    options.endingBalanceCents !== undefined && options.endingBalanceCents !== null
      ? "cli"
      : parsed.endingBalanceCents !== null
        ? "statement"
        : "none";

  // Infer from first/last running balance if not explicitly supplied
  if (beginningBalanceCents === null && transactions.length > 0 && transactions[0].runningBalanceCents !== null) {
    beginningBalanceCents = transactions[0].runningBalanceCents - transactions[0].amountCents;
    beginningSource = "inferred_from_first_row";
  }
  if (endingBalanceCents === null && transactions.length > 0) {
    const lastWithBal = [...transactions].reverse().find((t) => t.runningBalanceCents !== null);
    if (lastWithBal) {
      endingBalanceCents = lastWithBal.runningBalanceCents;
      endingSource = "inferred_from_last_row";
    }
  }

  let expectedEndingCents = null;
  let discrepancyCents = null;
  let isBalanced = null;

  if (beginningBalanceCents !== null && endingBalanceCents !== null) {
    expectedEndingCents = beginningBalanceCents + netActivityCents;
    discrepancyCents = endingBalanceCents - expectedEndingCents;
    isBalanced = discrepancyCents === 0;

    if (!isBalanced) {
      let hint = `Beginning (${formatCents(beginningBalanceCents)}) + Credits (${formatCents(totalCreditsCents)}) - Debits (${formatCents(totalDebitsCents)}) = ${formatCents(expectedEndingCents)}, but Ending is ${formatCents(endingBalanceCents)} (diff ${formatCents(discrepancyCents, { showPlus: true })}).`;
      if (discrepancyCents < 0) {
        hint += ` Ending is lower by ${formatCents(Math.abs(discrepancyCents))}: check for an unrecorded bank fee, dropped withdrawal, or flipped sign.`;
      } else {
        hint += ` Ending is higher by ${formatCents(discrepancyCents)}: check for a dropped deposit, extra debit, or flipped sign.`;
      }
      findings.push({
        severity: "error",
        code: "TIEOUT_DISCREPANCY",
        lineNumber: null,
        amountCents: discrepancyCents,
        message: hint,
      });
    }
  } else {
    findings.push({
      severity: "warning",
      code: "MISSING_BOUNDARY_BALANCES",
      lineNumber: null,
      message:
        "Both beginning and ending balances are required for a full tie-out. Pass --beginning and --ending if your file omits them.",
    });
  }

  // 1. Row-by-row Running Balance verification
  const runningBalanceBreaks = [];
  if (transactions.some((t) => t.runningBalanceCents !== null)) {
    let prevBal = beginningBalanceCents;
    for (const tx of transactions) {
      if (tx.runningBalanceCents === null) {
        if (prevBal !== null) {
          prevBal += tx.amountCents;
        }
        continue;
      }
      if (prevBal !== null) {
        const expectedRowBal = prevBal + tx.amountCents;
        const delta = tx.runningBalanceCents - expectedRowBal;
        if (delta !== 0) {
          const diagnosis = classifyDelta(delta, tx.amountCents);
          const brk = {
            rowIndex: tx.rowIndex,
            lineNumber: tx.lineNumber,
            date: tx.date,
            description: tx.description,
            amountCents: tx.amountCents,
            expectedBalanceCents: expectedRowBal,
            actualBalanceCents: tx.runningBalanceCents,
            deltaCents: delta,
            diagnosisCode: diagnosis.code,
            explanation: diagnosis.explanation,
          };
          runningBalanceBreaks.push(brk);
          findings.push({
            severity: "error",
            code: diagnosis.code,
            rowIndex: tx.rowIndex,
            lineNumber: tx.lineNumber,
            deltaCents: delta,
            message: `Row #${tx.rowIndex} (line ${tx.lineNumber}, ${tx.date} "${tx.description}"): expected balance ${formatCents(expectedRowBal)}, file shows ${formatCents(tx.runningBalanceCents)} (delta ${formatCents(delta, { showPlus: true })}). ${diagnosis.explanation}`,
          });
        }
      }
      // Re-anchor to statement running balance so one OCR error does not cascade into false positives on every subsequent row
      prevBal = tx.runningBalanceCents;
    }
  }

  // 2. Duplicate FITID detection (QBO/OFX)
  const fitIdMap = new Map();
  const duplicateFitIds = [];
  for (const tx of transactions) {
    if (!tx.fitId) continue;
    if (fitIdMap.has(tx.fitId)) {
      const first = fitIdMap.get(tx.fitId);
      duplicateFitIds.push({
        fitId: tx.fitId,
        firstRowIndex: first.rowIndex,
        firstLineNumber: first.lineNumber,
        duplicateRowIndex: tx.rowIndex,
        duplicateLineNumber: tx.lineNumber,
      });
      findings.push({
        severity: "error",
        code: "DUPLICATE_FITID",
        rowIndex: tx.rowIndex,
        lineNumber: tx.lineNumber,
        message: `Duplicate QBO <FITID> "${tx.fitId}" at row #${tx.rowIndex} (line ${tx.lineNumber}), first seen at row #${first.rowIndex} (line ${first.lineNumber}). QuickBooks may silently skip or duplicate this entry.`,
      });
    } else {
      fitIdMap.set(tx.fitId, tx);
    }
  }

  // 3. Potential duplicate transaction rows (same date + exact cent amount + normalized description)
  const seenKeys = new Map();
  const duplicateRows = [];
  for (const tx of transactions) {
    const normDesc = normalizeDescription(tx.description);
    if (!tx.date || !normDesc) continue;
    const key = `${tx.date}|${tx.amountCents}|${normDesc}`;
    if (seenKeys.has(key)) {
      const first = seenKeys.get(key);
      duplicateRows.push({
        firstRowIndex: first.rowIndex,
        firstLineNumber: first.lineNumber,
        duplicateRowIndex: tx.rowIndex,
        duplicateLineNumber: tx.lineNumber,
        date: tx.date,
        amountCents: tx.amountCents,
        description: tx.description,
      });
      findings.push({
        severity: "warning",
        code: "POTENTIAL_DUPLICATE_ROW",
        rowIndex: tx.rowIndex,
        lineNumber: tx.lineNumber,
        message: `Possible duplicate row at #${tx.rowIndex} (line ${tx.lineNumber}): matches row #${first.rowIndex} (${tx.date}, ${formatCents(tx.amountCents)}, "${tx.description}").`,
      });
    } else {
      seenKeys.set(key, tx);
    }
  }

  // 4. Check number sequence gap detection
  const numericChecks = transactions
    .filter((t) => t.checkNumber && /^\d+$/.test(t.checkNumber))
    .map((t) => ({ num: Number(t.checkNumber), rowIndex: t.rowIndex, lineNumber: t.lineNumber }))
    .sort((a, b) => a.num - b.num);

  const checkGaps = [];
  for (let i = 1; i < numericChecks.length; i++) {
    const prev = numericChecks[i - 1];
    const curr = numericChecks[i];
    if (curr.num === prev.num) {
      findings.push({
        severity: "warning",
        code: "DUPLICATE_CHECK_NUMBER",
        rowIndex: curr.rowIndex,
        lineNumber: curr.lineNumber,
        message: `Check #${curr.num} appears more than once (rows #${prev.rowIndex} and #${curr.rowIndex}).`,
      });
    } else if (curr.num - prev.num > 1 && curr.num - prev.num <= 50) {
      const missing = [];
      for (let n = prev.num + 1; n < curr.num; n++) {
        missing.push(n);
      }
      checkGaps.push({ after: prev.num, before: curr.num, missing });
      findings.push({
        severity: "info",
        code: "CHECK_SEQUENCE_GAP",
        rowIndex: curr.rowIndex,
        lineNumber: curr.lineNumber,
        message: `Check sequence gap between #${prev.num} and #${curr.num} (missing: ${missing.join(", ")}).`,
      });
    }
  }

  // 5. Date ordering / cross-year rollover check (e.g. 2026-12-29 followed by 2026-01-02)
  const dateAnomalies = [];
  let prevDateNum = null;
  let prevTx = null;
  let ascendingCount = 0;
  let descendingCount = 0;
  for (const tx of transactions) {
    const dNum = parseSortableDate(tx.date);
    if (dNum !== null && prevDateNum !== null) {
      if (dNum > prevDateNum) ascendingCount++;
      if (dNum < prevDateNum) descendingCount++;
    }
    if (dNum !== null) prevDateNum = dNum;
  }
  const expectedAscending = ascendingCount >= descendingCount;
  prevDateNum = null;
  for (const tx of transactions) {
    const dNum = parseSortableDate(tx.date);
    if (dNum !== null && prevDateNum !== null) {
      const outOfOrder = expectedAscending ? dNum < prevDateNum : dNum > prevDateNum;
      if (outOfOrder) {
        const yearRolloverHint =
          expectedAscending &&
          Math.floor(prevDateNum / 10000) === Math.floor(dNum / 10000) &&
          Math.floor((prevDateNum % 10000) / 100) === 12 &&
          Math.floor((dNum % 10000) / 100) === 1;
        dateAnomalies.push({
          rowIndex: tx.rowIndex,
          lineNumber: tx.lineNumber,
          previousDate: prevTx.date,
          currentDate: tx.date,
          likelyYearRolloverBug: yearRolloverHint,
        });
        findings.push({
          severity: yearRolloverHint ? "error" : "warning",
          code: yearRolloverHint ? "CROSS_YEAR_DATE_ROLLOVER" : "OUT_OF_ORDER_DATE",
          rowIndex: tx.rowIndex,
          lineNumber: tx.lineNumber,
          message: yearRolloverHint
            ? `Row #${tx.rowIndex} (line ${tx.lineNumber}) jumps from ${prevTx.date} back to ${tx.date} in the same year. This is a classic Dec-Jan statement year rollover bug.`
            : `Date out of order at row #${tx.rowIndex} (line ${tx.lineNumber}): ${tx.date} after ${prevTx.date}.`,
        });
      }
    }
    if (dNum !== null) {
      prevDateNum = dNum;
      prevTx = tx;
    }
  }

  const hasErrors = findings.some((f) => f.severity === "error");

  return {
    format: parsed.format,
    metadata: parsed.metadata || {},
    transactionCount: transactions.length,
    summary: {
      beginningBalanceCents,
      beginningSource,
      totalCreditsCents,
      totalDebitsCents,
      netActivityCents,
      expectedEndingCents,
      endingBalanceCents,
      endingSource,
      discrepancyCents,
      isBalanced,
    },
    diagnostics: {
      runningBalanceBreaks,
      duplicateFitIds,
      duplicateRows,
      checkGaps,
      dateAnomalies,
    },
    findings,
    status: isBalanced === true && !hasErrors ? "RECONCILED" : hasErrors || isBalanced === false ? "DISCREPANCY" : "INCOMPLETE",
  };
}

export function formatReport(result, filePath = "") {
  const s = result.summary;
  const lines = [];
  const headerLabel = filePath ? `Statement Tie-Out Report: ${filePath}` : "Statement Tie-Out Report";
  lines.push(headerLabel);
  lines.push("=".repeat(Math.min(76, Math.max(44, headerLabel.length))));
  lines.push(`Status            : ${result.status}`);
  lines.push(`Format            : ${result.format.toUpperCase()} (${result.transactionCount} transactions)`);
  lines.push(`Beginning Balance : ${formatCents(s.beginningBalanceCents)} (${s.beginningSource})`);
  lines.push(`+ Total Credits   : ${formatCents(s.totalCreditsCents)}`);
  lines.push(`- Total Debits    : ${formatCents(s.totalDebitsCents)}`);
  lines.push(`= Expected Ending : ${formatCents(s.expectedEndingCents)}`);
  lines.push(`Reported Ending   : ${formatCents(s.endingBalanceCents)} (${s.endingSource})`);
  lines.push(
    `Discrepancy       : ${s.discrepancyCents === null ? "N/A" : formatCents(s.discrepancyCents, { showPlus: true })}`
  );

  if (result.findings.length === 0) {
    lines.push("");
    lines.push("Checks            : All checks passed (math, running balance, duplicates, sequence, dates).");
  } else {
    lines.push("");
    lines.push(`Findings (${result.findings.length}):`);
    for (const f of result.findings) {
      const tag = f.severity.toUpperCase().padEnd(7);
      lines.push(`  [${tag}] ${f.code}: ${f.message}`);
    }
  }

  return lines.join("\n");
}
