import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { parseCents, formatCents } from "./cents.js";
import { parseCsvStatement, parseCsvRows } from "./csv-parser.js";
import { parseQboStatement } from "./qbo-parser.js";
import { reconcileStatement, formatReport } from "./tieout.js";

export function detectFormat(content, filePath = "") {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".qbo" || ext === ".ofx" || ext === ".qfx") {
    return "qbo";
  }
  if (ext === ".csv" || ext === ".txt") {
    return "csv";
  }
  if (/<OFX[\s>]/i.test(content) || /<STMTTRN>/i.test(content)) {
    return "qbo";
  }
  return "csv";
}

export function tieOutContent(content, options = {}) {
  const format = options.format || detectFormat(content, options.filePath || "");
  const parsed = format === "qbo" ? parseQboStatement(content) : parseCsvStatement(content);

  const beginningBalanceCents =
    options.beginning !== undefined && options.beginning !== null
      ? parseCents(options.beginning)
      : undefined;
  const endingBalanceCents =
    options.ending !== undefined && options.ending !== null
      ? parseCents(options.ending)
      : undefined;

  if (options.beginning !== undefined && beginningBalanceCents === null) {
    throw new Error(`Invalid --beginning amount: "${options.beginning}"`);
  }
  if (options.ending !== undefined && endingBalanceCents === null) {
    throw new Error(`Invalid --ending amount: "${options.ending}"`);
  }

  return reconcileStatement(parsed, {
    beginningBalanceCents,
    endingBalanceCents,
  });
}

export function tieOutFile(filePath, options = {}) {
  const content = readFileSync(filePath, "utf8");
  return tieOutContent(content, { ...options, filePath });
}

export {
  parseCents,
  formatCents,
  parseCsvRows,
  parseCsvStatement,
  parseQboStatement,
  reconcileStatement,
  formatReport,
};
