<p align="center">
  <img src="media/icon.png" alt="BAI2 File Validator & Viewer icon" width="128" height="128">
</p>

# BAI2 File Validator & Viewer

Validate, visualize and measure **BAI2** cash management balance reporting files (`.bai`, `.bai2`) without leaving VS Code.

## Features

- **Validation** as you type, shown in the Problems panel and status bar. Checks record structure (01/02/03/16/49/88/98/99), delimiters and physical record length, field formats, type codes, funds types and availability amounts, and every control total, account, group and record count.
- **Reconciliation warnings**: summary totals (100/400) and item counts against the transaction details, and opening ledger + credits - debits against the closing ledger.
- **Quick fixes** for wrong control totals and counts, missing `/` delimiters and blank lines, plus **BAI2: Recalculate Control Totals & Counts**.
- **Syntax highlighting and hover**: every field is coloured, and hovering explains it and decodes it (type codes, dates, amounts in the account's currency...). `88` continuations are followed.
- **Preview** (`BAI2: Open Preview to the Side`, or the toolbar icon): File > Group > Account tree, a balance table per account, transactions with a field-by-field breakdown, trailers reconciled against the data, and line numbers that jump to the editor.
- **Metrics** (`BAI2: Show Metrics`), kept separate per currency: ledger and available balances, credits vs debits by account, breakdowns by type code, size and funds availability, largest transactions.
- **Configuration screen** (`BAI2: Open Configuration`, or the gear icon): settings, bank-specific type code names, business rules, per-file profiles and per-rule severities.
- **Export** transactions to CSV or the whole file to JSON.
- **Privacy**: account numbers, and digit runs of six or more in references and text, are masked in the preview and exports unless you reveal them. The editor and hovers show the real file. Nothing leaves your machine.

## Screenshots

**Preview: file structure** with balances, masked account numbers, problems in place and trailers reconciled (`sample-with-errors.bai`):

![Preview showing the file structure and highlighted errors](docs/images/preview-structure.png)

**Problems tab:**

![Problems tab listing every issue with its rule code](docs/images/preview-problems.png)

**Metrics** (`valid-prior-day.bai`):

![Metrics dashboard with balances, charts and breakdowns](docs/images/metrics.png)

**Configuration screen:**

![Configuration screen](docs/images/configuration.png)

**File-specific rules:**

![File-specific rule profiles](docs/images/configuration-profiles.png)

## Settings

Easiest via **BAI2: Open Configuration**; the same values can be edited in `settings.json`.

| Setting | Purpose |
|---|---|
| `bai2Validation.validateOnType` | Validate while typing (default on) |
| `bai2Validation.maskSensitiveData` | Mask account numbers in views and exports (default on) |
| `bai2Validation.preview.maxEntries` | Max transaction rows rendered in the preview |
| `bai2Validation.typeCodes` | Names for your bank's own type codes, e.g. `{ "921": "Lockbox sweep credit" }` |
| `bai2Validation.severityOverrides` | e.g. `{ "BAI004": "off", "BAI854": "error" }` |
| `bai2Validation.rules` | Business rules (see below) |
| `bai2Validation.rulesByFile` | Rule profiles chosen by file name |

Business rules (amounts are in major units, such as dollars):

```json
"bai2Validation.rules": {
  "maxTransactionAmount": 250000,
  "minClosingAvailable": 10000,
  "allowedCurrencies": ["USD"],
  "blockedTypeCodes": ["555"],
  "requiredTypeCodes": ["010", "015"],
  "flagDuplicateTransactions": true
}
```

## Rules by file name

Add profiles under `bai2Validation.rulesByFile`, each with a glob `pattern` and any keys from `bai2Validation.rules`:

```json
"bai2Validation.rulesByFile": [
  { "name": "Lockbox", "pattern": "lockbox-*.bai",
    "rules": { "allowedTypeCodes": ["115", "116", "118"] } },
  { "name": "Test files", "pattern": "*-test.bai",
    "rules": { "maxTransactionAmount": null },
    "severityOverrides": { "BAI854": "off" } }
]
```

- **Matching:** case-insensitive. `*` matches within a name, `**` crosses folders, `?` is one character, `{a,b}` is a choice. A pattern with a slash is matched against the end of the full path.
- **Layering:** every matching profile applies on top of the base rules, in order; later ones win key by key. `"inherit": false` discards everything applied so far.

## Rule codes

| Range | Area |
|---|---|
| BAI001-005 | Characters, line length, blank lines, delimiters |
| BAI100-114 | File structure and record order |
| BAI201-205 | Field formats |
| BAI301-305 | File and group headers |
| BAI501-506 | Account records |
| BAI601-605 | Transactions and funds types |
| BAI701-813 | Control totals and counts |
| BAI851-854 | Balance and summary reconciliation |
| BAI901-913 | Your custom rules |

## How the specification is applied

Banks differ in how they produce BAI2. These are the choices made here; change a rule's severity or turn it off if your bank differs.

- **Control totals:** an account total is the algebraic sum of the amounts in its `03` and `16` records; availability breakdowns are not added again. A group or file total may equal either that data or the sum of the trailers below it, so one wrong account total is reported once.
- **Record counts** are physical lines, including `88` continuations and the trailer itself.
- **Delimiters:** a record ends with `/`. Transaction text runs to the end of the record, so lines holding text need none.
- **Continuations:** each `88` continues with the next field, or with more text. An `88` after a complete `49` or `98` trailer is read as the `98` or `99` it was probably meant to be, with a BAI114 warning.
- **Bad amounts:** while any amount is not numeric, total quick fixes and recalculation are withheld.
- **Type codes:** Unlisted codes are noted as BAI501; name them in `bai2Validation.typeCodes` to silence that.
- **Currency:** account, else group, else USD. Implied decimals follow the currency (0 for JPY, 3 for KWD, 2 for most).

## Build and install the extension (.vsix)

Prerequisites: [Node.js](https://nodejs.org) 18 or later, and VS Code 1.90 or later.

```
npm install
npm test
npm run package
code --install-extension bai2-validator-0.1.0.vsix
```

`npm run package` passes placeholder `--baseContentUrl/--baseImagesUrl` values. Before publishing to the Marketplace, add a `repository` URL to `package.json`, remove those flags, and replace the placeholder `publisher` (`local-dev`).

## Development

Press **F5** to launch an Extension Development Host opened on `samples/`. `npm run watch` recompiles on save. Screenshots are regenerated with `node scripts/screenshots.js` (needs Edge or Chrome).

Put real bank files in `samples/private/`, which is git-ignored.

## License

[MIT](LICENSE)
