# Contributing

statement-tieout-cli stays small. Changes should keep that shape.

Use only modules that ship with Node.js. Do not add an external npm dependency.

Keep money math in integer cents. Do not switch balances, amounts, or discrepancies to floating point.

Run npm test before you open a pull request. The suite needs to be fully green.

Files under samples/ must be pure synthetic data you made up. Do not commit a real bank statement, a real account number, a customer name, or any row copied from a client export.

Check the local behavior with:

```bash
npm test
npm run demo:balanced
node ./bin/statement-tieout.js ./samples/02-ocr-shifted-row.csv
```

The balanced sample exits 0. The OCR sample exits 2.
