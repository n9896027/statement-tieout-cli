/**
 * Exact integer-cent amount parsing and formatting.
 * Uses integer math (cents) so totals never drift due to IEEE-754 floats.
 */

export function parseCents(raw) {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    return Math.round(raw * 100);
  }

  let s = String(raw).trim();
  if (!s || s === "-" || s === "--" || s.toUpperCase() === "N/A") {
    return null;
  }

  let negative = false;

  // Accounting parentheses: (1,234.56)
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1).trim();
  }

  // Trailing debit/credit markers: 123.45 DR / 123.45 CR
  const suffixMatch = s.match(/\s+(DR|CR)$/i);
  if (suffixMatch) {
    if (suffixMatch[1].toUpperCase() === "DR") {
      negative = true;
    }
    s = s.slice(0, -suffixMatch[0].length).trim();
  }

  // Trailing minus sign: 123.45-
  if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1).trim();
  }

  // Leading sign
  if (s.startsWith("-")) {
    negative = true;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }

  // Strip currency symbols, spaces, and thousands commas
  s = s.replace(/[$£€¥,\s]/g, "");

  // Handle another leading sign after currency symbol, e.g. $-12.34
  if (s.startsWith("-")) {
    negative = true;
    s = s.slice(1);
  }

  if (!/^\d+(\.\d{1,4})?$/.test(s)) {
    return null;
  }

  const [wholePart, fracPart = ""] = s.split(".");
  const paddedFrac = (fracPart + "00").slice(0, 2);
  let cents = Number(wholePart) * 100 + Number(paddedFrac);

  // Round half-up if sub-cent digits appear (e.g. 12.345)
  if (fracPart.length > 2 && Number(fracPart[2]) >= 5) {
    cents += 1;
  }

  if (!Number.isSafeInteger(cents)) {
    return null;
  }

  return negative ? (cents === 0 ? 0 : -cents) : cents;
}

export function formatCents(cents, options = {}) {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) {
    return "N/A";
  }
  const { showPlus = false, currency = "$" } = options;
  const rounded = Math.round(cents);
  const sign = rounded < 0 ? "-" : showPlus && rounded > 0 ? "+" : "";
  const abs = Math.abs(rounded);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${currency}${wholeFormatted}.${frac}`;
}
