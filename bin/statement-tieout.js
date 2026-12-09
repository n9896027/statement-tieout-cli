#!/usr/bin/env node

import { basename } from "node:path";
import { tieOutFile, formatReport } from "../src/index.js";

function printHelp() {
  console.log(`statement-tieout - Local exact-cent bank statement tie-out CLI (CSV & QBO/OFX)

Usage:
  statement-tieout <statement.csv|statement.qbo> [options]

Options:
  --beginning <amount>   Override or supply the statement beginning balance
  --ending <amount>      Override or supply the statement ending balance
  --json                 Print machine-readable JSON output
  --quiet                Print only status line and exit code
  -h, --help             Show this help message

Exit codes:
  0  Statement ties out to $0.00 with no error-level findings
  2  Discrepancy or error-level anomaly detected
  1  Invalid arguments or unreadable input file`);
}

function parseArgs(argv) {
  const opts = {
    file: null,
    beginning: undefined,
    ending: undefined,
    json: false,
    quiet: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--quiet") {
      opts.quiet = true;
    } else if (arg === "--beginning" || arg === "-b") {
      opts.beginning = argv[++i];
      if (opts.beginning === undefined) {
        throw new Error("Missing value after --beginning");
      }
    } else if (arg === "--ending" || arg === "-e") {
      opts.ending = argv[++i];
      if (opts.ending === undefined) {
        throw new Error("Missing value after --ending");
      }
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!opts.file) {
      opts.file = arg;
    } else {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }
  }

  return opts;
}

try {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.file) {
    printHelp();
    process.exit(opts.help ? 0 : 1);
  }

  const result = tieOutFile(opts.file, {
    beginning: opts.beginning,
    ending: opts.ending,
  });

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (opts.quiet) {
    console.log(
      `${result.status} | discrepancy_cents=${result.summary.discrepancyCents ?? "null"} | findings=${result.findings.length}`
    );
  } else {
    console.log(formatReport(result, basename(opts.file)));
  }

  process.exit(result.status === "RECONCILED" ? 0 : 2);
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
