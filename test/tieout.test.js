import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  parseCents,
  formatCents,
  tieOutFile,
  tieOutContent,
  formatReport,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");
const binPath = join(rootDir, "bin", "statement-tieout.js");
const samplesDir = join(rootDir, "samples");

describe("parseCents and formatCents", () => {
  it("parses standard, parenthesized, trailing-minus, and DR/CR bank formats", () => {
    assert.equal(parseCents("$1,234.56"), 123456);
    assert.equal(parseCents("(1,234.56)"), -123456);
    assert.equal(parseCents("420.10-"), -42010);
    assert.equal(parseCents("85.00 DR"), -8500);
    assert.equal(parseCents("85.00 CR"), 8500);
    assert.equal(parseCents("$-0.01"), -1);
    assert.equal(parseCents("0.00"), 0);
    assert.equal(parseCents(""), null);
    assert.equal(parseCents("not-a-number"), null);
  });

  it("formats exact integer cents without float drift", () => {
    assert.equal(formatCents(2433900), "$24,339.00");
    assert.equal(formatCents(-29000), "-$290.00");
    assert.equal(formatCents(3500, { showPlus: true }), "+$35.00");
    assert.equal(formatCents(0), "$0.00");
  });
});

describe("sample 01: balanced checking CSV", () => {
  it("reconciles to $0.00 with zero findings", () => {
    const res = tieOutFile(join(samplesDir, "01-balanced-checking.csv"));
    assert.equal(res.status, "RECONCILED");
    assert.equal(res.summary.beginningBalanceCents, 2485000);
    assert.equal(res.summary.totalCreditsCents, 966050);
    assert.equal(res.summary.totalDebitsCents, 1017150);
    assert.equal(res.summary.expectedEndingCents, 2433900);
    assert.equal(res.summary.endingBalanceCents, 2433900);
    assert.equal(res.summary.discrepancyCents, 0);
    assert.equal(res.summary.isBalanced, true);
    assert.equal(res.findings.length, 0);
  });
});

describe("sample 02: OCR shifted sign CSV", () => {
  it("flags -$290.00 discrepancy, pinpoints row #3 sign flip, and spots check gap", () => {
    const res = tieOutFile(join(samplesDir, "02-ocr-shifted-row.csv"));
    assert.equal(res.status, "DISCREPANCY");
    assert.equal(res.summary.isBalanced, false);
    assert.equal(res.summary.discrepancyCents, -29000);
    assert.equal(res.diagnostics.runningBalanceBreaks.length, 1);

    const brk = res.diagnostics.runningBalanceBreaks[0];
    assert.equal(brk.rowIndex, 3);
    assert.equal(brk.diagnosisCode, "SIGN_FLIPPED");
    assert.equal(brk.deltaCents, -29000);

    assert.equal(res.diagnostics.checkGaps.length, 1);
    assert.deepEqual(res.diagnostics.checkGaps[0].missing, [2016, 2017]);
  });
});

describe("sample 03: unrecorded bank fee QBO", () => {
  it("detects -$35.00 missing bank fee discrepancy and duplicate FITID", () => {
    const res = tieOutFile(join(samplesDir, "03-extra-bank-fee.qbo"));
    assert.equal(res.format, "qbo");
    assert.equal(res.status, "DISCREPANCY");
    assert.equal(res.summary.beginningBalanceCents, 1425000);
    assert.equal(res.summary.endingBalanceCents, 1767225);
    assert.equal(res.summary.expectedEndingCents, 1770725);
    assert.equal(res.summary.discrepancyCents, -3500);

    assert.equal(res.diagnostics.duplicateFitIds.length, 1);
    assert.equal(res.diagnostics.duplicateFitIds[0].fitId, "20261014001");
  });
});

describe("edge cases: decimal shift, duplicate rows, and cross-year rollover", () => {
  it("identifies a 10x OCR decimal shift and duplicate transaction rows", () => {
    const csv = [
      "# Beginning Balance: 1000.00",
      "# Ending Balance: 876.60",
      "Date,Description,Amount,Running Balance",
      "2026-12-28,COFFEE SHOP,-12.34,987.66",
      "2026-12-29,OFFICE SUPPLIES,-123.40,975.32",
      "2026-12-29,COFFEE SHOP,-12.34,962.98",
      "2026-01-02,JANUARY RENT,-86.38,876.60",
    ].join("\n");

    const res = tieOutContent(csv, { format: "csv" });
    assert.equal(res.status, "DISCREPANCY");
    assert.ok(
      res.diagnostics.runningBalanceBreaks.some(
        (b) => b.rowIndex === 2 && b.diagnosisCode === "OCR_DECIMAL_SHIFT"
      )
    );
    assert.ok(
      res.diagnostics.dateAnomalies.some(
        (a) => a.rowIndex === 4 && a.likelyYearRolloverBug === true
      )
    );
    const report = formatReport(res, "inline.csv");
    assert.match(report, /OCR_DECIMAL_SHIFT/);
    assert.match(report, /CROSS_YEAR_DATE_ROLLOVER/);
  });

  it("infers beginning and ending balances from running balance when headers omit them", () => {
    const csv = [
      "Date,Payee,Amount,Balance",
      "2026-11-01,DEPOSIT,500.00,1500.00",
      "2026-11-02,PAYMENT,-200.00,1300.00",
    ].join("\n");

    const res = tieOutContent(csv, { format: "csv" });
    assert.equal(res.status, "RECONCILED");
    assert.equal(res.summary.beginningBalanceCents, 100000);
    assert.equal(res.summary.beginningSource, "inferred_from_first_row");
    assert.equal(res.summary.endingBalanceCents, 130000);
    assert.equal(res.summary.discrepancyCents, 0);
  });
});

describe("CLI process execution", () => {
  it("exits 0 on balanced CSV and prints JSON when --json is passed", () => {
    const out = execFileSync(
      process.execPath,
      [binPath, join(samplesDir, "01-balanced-checking.csv"), "--json"],
      { encoding: "utf8" }
    );
    const parsed = JSON.parse(out);
    assert.equal(parsed.status, "RECONCILED");
    assert.equal(parsed.summary.discrepancyCents, 0);
  });

  it("exits 2 on discrepancy CSV so shell pipelines fail closed", () => {
    let exitCode = 0;
    let stdout = "";
    try {
      execFileSync(
        process.execPath,
        [binPath, join(samplesDir, "02-ocr-shifted-row.csv")],
        { encoding: "utf8" }
      );
    } catch (err) {
      exitCode = err.status;
      stdout = err.stdout || "";
    }
    assert.equal(exitCode, 2);
    assert.match(stdout, /SIGN_FLIPPED/);
    assert.match(stdout, /-\$290\.00/);
  });

  it("detects duplicate CSV rows and honors --beginning CLI override on QBO", () => {
    const dupCsv = [
      "# Beginning Balance: 500.00",
      "# Ending Balance: 400.00",
      "Date,Description,Amount",
      "2026-10-01,CLOUD HOSTING,-50.00",
      "2026-10-01,CLOUD HOSTING,-50.00",
    ].join("\n");
    const dupRes = tieOutContent(dupCsv, { format: "csv" });
    assert.equal(dupRes.summary.isBalanced, true);
    assert.equal(dupRes.diagnostics.duplicateRows.length, 1);

    let exitCode = 0;
    let stdout = "";
    try {
      execFileSync(
        process.execPath,
        [
          binPath,
          join(samplesDir, "03-extra-bank-fee.qbo"),
          "--beginning",
          "14215.00",
          "--json",
        ],
        { encoding: "utf8" }
      );
    } catch (err) {
      exitCode = err.status;
      stdout = err.stdout || "";
    }
    assert.equal(exitCode, 2); // still fails closed due to DUPLICATE_FITID
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.summary.discrepancyCents, 0);
    assert.equal(parsed.diagnostics.duplicateFitIds.length, 1);
  });
});
