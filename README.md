# statement-tieout-cli

Zero-dependency Node.js CLI and library to check bank statement exports (`.csv` and `.qbo` / `.ofx`) locally before you import them into QuickBooks, Xero, or Excel.

> **Companion Benchmarks & Zero-Upload Tools:**
> - **[bank-statement-pdf-quirks](https://github.com/n9896027/bank-statement-pdf-quirks)** — Catalog of 55 global bank statement PDF parsing traps (US, UK/EU DATEV, UAE/GCC, APAC) + 12-case synthetic PDF/CSV/QBO test corpus.
> - **[StatementLocal](https://statementlocal.app/?utm_source=github&utm_medium=statement_tieout_cli)** — Offline Rust WASM + Tauri PDF-to-`.QBO`/Xero/Excel converter with exact-cent reconciliation (`$0` cloud upload) and a free [3-Second Browser Preflight](https://statementlocal.app/preflight/?utm_source=github&utm_medium=statement_tieout_cli).
> - **[StatementLocal Desktop & Workbench](https://statementlocal.app/download/?utm_source=github&utm_medium=statement_tieout_cli)** — Download the macOS/Windows desktop app or [open the browser workbench](https://statementlocal.app/app/?utm_source=github&utm_medium=statement_tieout_cli) to convert bank PDFs to QuickBooks, Xero, or Excel locally.
> - **[Picily](https://picily.com/?utm_source=github&utm_medium=statement_tieout_cli)** — Free zero-upload browser inspector to strip hidden EXIF/PDF metadata and redact bank screenshots before sharing.

It verifies `Beginning Balance + Credits - Debits = Ending Balance` in exact integer cents, flags row-level running-balance breaks, and catches duplicate rows, duplicate QBO `<FITID>` tags, check sequence gaps, and Dec-to-Jan year rollover bugs.

Everything runs locally on your machine with Node.js built-ins only. No files are uploaded anywhere.

## Why this exists

When you convert a PDF bank statement or clean up a CSV for catch-up bookkeeping, one flipped sign or dropped bank fee can throw off reconciliation hours later inside QuickBooks or Xero. Running a one-second tie-out check before import catches the bad line while the statement is still in front of you.

## Requirements

- Node.js 18 or newer
- No external npm dependencies

## Quick Start

Run directly against the included synthetic sample statements:

```bash
# 1. Balanced checking CSV ($0.00 discrepancy, exit code 0)
node ./bin/statement-tieout.js ./samples/01-balanced-checking.csv

# 2. OCR sign-flip CSV (-$290.00 discrepancy, pinpoints Row #3 + check gap, exit code 2)
node ./bin/statement-tieout.js ./samples/02-ocr-shifted-row.csv

# 3. Unrecorded $35.00 bank fee + duplicate FITID in a .qbo file (exit code 2)
node ./bin/statement-tieout.js ./samples/03-extra-bank-fee.qbo --beginning 14250.00
```

Pass `--json` for CI or script integration, or `--beginning` / `--ending` when your bank export omits header balances:

```bash
node ./bin/statement-tieout.js ./export.csv --beginning 10000.00 --ending 11580.06
node ./bin/statement-tieout.js ./export.qbo --beginning 14250.00 --json
```

## What It Checks

- **Exact-cent math**: Parses `$1,234.56`, `(1,234.56)`, `1,234.56-`, and `DR`/`CR` notations into integer cents to avoid floating-point drift.
- **Running-balance localization**: Compares `previous_balance + row_amount` against each row's running balance and classifies common OCR failures (`SIGN_FLIPPED`, `OCR_DECIMAL_SHIFT`, `DUPLICATE_OR_EXCLUDED_ROW`).
- **QBO/OFX hygiene**: Parses both OFX 1.x SGML and OFX 2.x XML `.qbo` files, checks `<LEDGERBAL><BALAMT>` against transaction net activity, and flags duplicate `<FITID>` entries that cause QuickBooks import collisions.
- **Sequence and date checks**: Flags missing check numbers, duplicate transaction rows, and Dec-to-Jan year rollovers where January rows inherit the prior year.

## Exit Codes

| Code | Meaning |
| --- | --- |
| `0` | Statement ties out to `$0.00` with no error-level findings |
| `2` | Math discrepancy or error-level anomaly found |
| `1` | CLI usage error or unreadable file |

## Programmatic API

```js
import { tieOutFile, formatReport } from "statement-tieout-cli";

const result = tieOutFile("./samples/02-ocr-shifted-row.csv");
console.log(result.status); // "DISCREPANCY"
console.log(result.summary.discrepancyCents); // -29000
console.log(result.diagnostics.runningBalanceBreaks[0].diagnosisCode); // "SIGN_FLIPPED"
console.log(formatReport(result, "02-ocr-shifted-row.csv"));
```

## Run Tests

```bash
npm test
```

## Need PDF-to-QBO/Excel Conversion First?

This CLI checks `.csv` and `.qbo` files you already have. If your clients only send multi-page or scanned PDF bank statements, [StatementLocal](https://statementlocal.app) extracts transactions directly from PDFs with zero uploads (in-browser Rust WebAssembly plus an Apple-notarized macOS desktop app with offline Apple Vision OCR and a Windows desktop build), runs the same exact-cent tie-out before export, and outputs `.qbo`, `.iif`, Xero `.csv`, and formula-verified `.xlsx` with flat pricing and no per-page credits. For a quick no-install privacy metadata and bad-row check on any PDF, use the free [3-Second Preflight](https://statementlocal.app/preflight/).

## Related Projects

- **[bank-statement-pdf-quirks](https://github.com/n9896027/bank-statement-pdf-quirks)** — Open-source catalog of 55 global bank statement PDF quirks, regional field guides, and a 12-case synthetic PDF/CSV/QBO benchmark suite to test your parser before production.
- **[StatementLocal](https://statementlocal.app/?utm_source=github&utm_medium=statement_tieout_cli)** — 100% local offline Rust WASM + desktop converter turning messy multi-page or scanned bank PDFs into QuickBooks `.QBO`, Xero `.CSV`, and formula-verified `.xlsx` with exact-cent tie-out and zero uploads ([3-Second Preflight](https://statementlocal.app/preflight/?utm_source=github&utm_medium=statement_tieout_cli)).
- **[Picily](https://picily.com/?utm_source=github&utm_medium=statement_tieout_cli)** — Free zero-upload browser tool to strip hidden EXIF/PDF metadata and redact sensitive account numbers from bank screenshots before sharing.

## Affiliate Program

Recommend StatementLocal to bookkeepers, CPAs, or small-business clients? Join the open partner program (instant approval, 180-day cookie):

- **Affiliate Program (Earn 30% lifetime recurring):** https://affiliates.creem.io/join/statementlocal

## License

MIT
