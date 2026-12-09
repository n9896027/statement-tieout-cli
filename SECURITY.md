# Security Policy

statement-tieout-cli is a 100 percent local Node.js CLI with zero network dependencies. It reads CSV and QBO files on the machine where you run it, computes the tie out in integer cents, and prints the result. It does not open sockets, upload files, or send statement data anywhere.

## Supported versions

The 1.0.x line is supported on Node.js 18, 20, and 22.

## Reporting a vulnerability

Send security reports through GitHub Private Vulnerability Reporting:

https://github.com/n9896027/statement-tieout-cli/security/advisories/new

Do not file a public issue for a problem that is still unfixed. Include the CLI version, the Node.js version, and a short description. If you need a sample file, invent one. Never attach a real bank statement, account number, or customer record.

A report is acknowledged, checked against the current source, and fixed in a new release when it is valid.
