# Hacksaw Hub Money: build plan

Package and repo name: `hacksaw-hub-money`. Name shown in the app: "Hacksaw Hub Money".

A local-only web app that shows the combined value of all my accounts, with history, and keeps my own copy of every transaction. One user, one computer, no bank connections.

## Rules that don't bend

1. **Local only.** The server listens on `127.0.0.1`. No analytics, CDN assets, remote fonts or other outbound requests.
2. **Real data stays out of the repo.** The database lives in `DATA_DIR` (default `~/.hacksaw-hub-money`). Tests use made-up fixtures only.
3. **Claude Code never reads `DATA_DIR` or a real bank file (QFX or Venmo CSV).** If a real file breaks the parser, use the masked output of `npm run inspect` (Phase 1). When Claude Code runs the app, it sets `DATA_DIR` to a temporary folder.
4. **Bank data is never edited.** Merchants and categories sit beside it.
5. **My choices win.** Nothing automated overwrites a value marked `manual`.
6. **Money is integer cents.** Parse amounts from strings, never through floats. Debts are negative, so net worth is a plain sum.

## Version 1

**In**
- Add, edit and close accounts
- Import QFX files, and Venmo's CSV statements, by drag and drop on the account's own page, several at once
- Undo an import
- Enter a manual balance with a date (401k, cash and so on; cash purchases aren't tracked)
- Combined total, account list and history chart
- Clear dates everywhere: when each balance was true, and when I last updated it
- Transaction list, where I can set a category
- Merchants with my own name and a category for all of their transactions
- Spending and income by category and month
- Database backup command

**Out for now:** tags (one category per transaction is enough, and it adds up; the empty tables stay in case), Kev, automatic syncing, investment QFX files, login, phone access.

## Stack

| Part | Choice | Why |
|---|---|---|
| Interface | React + Vite | Familiar and quick |
| Server | Node (current LTS) + Hono | Browsers can't use a SQLite file on disk directly; Hono is small and typed |
| Database | SQLite via `better-sqlite3` | One file, simple synchronous calls |
| Queries | Plain SQL and numbered migration files | Small schema, and readable by other tools |
| Validation | Zod, shared by both sides | One definition of each request |
| Chart | Recharts | Enough for one line chart |
| Tests | Vitest | Fits Vite |

Use current stable versions. In development, Vite proxies `/api` to the server. `npm run build && npm start` runs everything as one process on one port.

```
src/
  shared/    Zod schemas and types
  server/    index.ts, routes/, db/migrations/
  core/      qfx/, venmo/, history.ts, money.ts   (pure functions, no I/O)
  web/       React app
fixtures/    made-up bank files
```

## Data model

```sql
CREATE TABLE accounts (
  id                INTEGER PRIMARY KEY,
  name              TEXT NOT NULL,
  institution       TEXT,
  kind              TEXT NOT NULL CHECK (kind IN
                      ('cash','checking','savings','credit','retirement','investment','loan','property','other')),
  update_method     TEXT NOT NULL CHECK (update_method IN ('import','manual')),
  update_url        TEXT,                        -- http(s) only
  closed_on         TEXT,
  notes             TEXT
) STRICT;

CREATE TABLE imports (
  id            INTEGER PRIMARY KEY,
  account_id    INTEGER NOT NULL REFERENCES accounts(id),
  file_name     TEXT NOT NULL,
  sha256        TEXT NOT NULL UNIQUE,            -- same file twice does nothing (Venmo: plus the dates)
  last4         TEXT,                            -- of the account number, to catch a wrong account
  start_on      TEXT,                            -- DTSTART (Venmo: see below)
  end_on        TEXT,                            -- DTEND
  downloaded_on TEXT,                            -- DTSERVER; that day is only partly covered
  imported_at   TEXT NOT NULL
) STRICT;

-- An account is updated by import or by hand, never both.
CREATE TABLE balances (
  id            INTEGER PRIMARY KEY,
  account_id    INTEGER NOT NULL REFERENCES accounts(id),
  as_of         TEXT NOT NULL,                   -- date the balance was true
  amount_cents  INTEGER NOT NULL,
  import_id     INTEGER UNIQUE REFERENCES imports(id),  -- null = typed in by me
  recorded_at   TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX one_manual_balance_per_day ON balances (account_id, as_of) WHERE import_id IS NULL;
-- One balance per account per day: the newest import wins.
CREATE VIEW current_balances AS
  SELECT * FROM balances WHERE id IN (SELECT MAX(id) FROM balances GROUP BY account_id, as_of);

CREATE TABLE merchants (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE merchant_aliases (
  pattern     TEXT PRIMARY KEY,
  merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  source      TEXT NOT NULL CHECK (source IN ('manual','rule','kev','llm'))
) STRICT;

CREATE TABLE categories (
  id             INTEGER PRIMARY KEY,
  name           TEXT NOT NULL UNIQUE,
  description    TEXT,
  counts_as_flow INTEGER NOT NULL DEFAULT 1      -- 0 = ignore in spending and income
) STRICT;
INSERT INTO categories (name, description, counts_as_flow)
VALUES ('Transfer', 'Money moved between my own accounts, including card payments', 0);

CREATE TABLE transactions (
  id                  INTEGER PRIMARY KEY,
  account_id          INTEGER NOT NULL REFERENCES accounts(id),
  bank_id             TEXT NOT NULL,             -- FITID
  posted_on           TEXT NOT NULL,
  amount_cents        INTEGER NOT NULL,
  raw_type            TEXT,                      -- TRNTYPE
  raw_name            TEXT,
  raw_memo            TEXT,
  sic                 TEXT,                      -- business type code, often missing
  merchant_id         INTEGER REFERENCES merchants(id),
  category_id         INTEGER REFERENCES categories(id),
  category_source     TEXT CHECK (category_source IN ('manual','rule','kev','llm')),
  category_confidence REAL,
  replaced_by_id      INTEGER REFERENCES transactions(id),  -- set = an unused version, ignore it
  UNIQUE (account_id, bank_id, posted_on, amount_cents)
) STRICT;
CREATE INDEX transactions_by_date ON transactions (account_id, posted_on);

-- Which files listed which transactions. Needed to undo an import, and to tell
-- whether a balance already included a transaction.
CREATE TABLE import_transactions (
  import_id      INTEGER NOT NULL REFERENCES imports(id),
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  PRIMARY KEY (import_id, transaction_id)
) STRICT;
CREATE INDEX import_transactions_by_transaction ON import_transactions (transaction_id);

CREATE TABLE tags (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  description TEXT
) STRICT;

CREATE TABLE transaction_tags (
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  tag_id         INTEGER NOT NULL REFERENCES tags(id),
  source         TEXT NOT NULL CHECK (source IN ('manual','rule','kev','llm')),
  confidence     REAL,
  PRIMARY KEY (transaction_id, tag_id)
) STRICT;
```

Migration 2 adds the category a merchant gives its transactions:

```sql
ALTER TABLE merchants ADD COLUMN category_id INTEGER REFERENCES categories(id);
```

- Run `PRAGMA foreign_keys = ON` on every connection.
- Dates are `YYYY-MM-DD` text. `recorded_at` and `imported_at` are UTC timestamps.
- Every account shows two dates, both calculated: "Balance as of" (newest `balances.as_of`) and "Imported" or "Entered" (when I last did it). A file imported today can hold an older balance.
- `update_method` can't change once an account has balances or imports.
- Daily balances are calculated, never stored.

## QFX import

**The parser must handle**
- OFX 1.x (SGML, where values often have no closing tag) and OFX 2.x (XML)
- Files that are all on one line
- The character set in the header, often Windows-1252, and entities such as `&amp;`
- Dates such as `20261228120000.000[-5:EST]`: take the first 8 digits and don't shift time zones
- Several accounts in one file: reject it and ask for one export per account

**What to read**

| Need | Where |
|---|---|
| Bank account | `BANKACCTFROM`: last 4 of `ACCTID` |
| Credit card | `CCACCTFROM`: last 4 of `ACCTID` |
| Download date | `SONRS`: `DTSERVER` |
| Date coverage | `BANKTRANLIST`: `DTSTART`, `DTEND` |
| Transactions | `STMTTRN`: `FITID`, `DTPOSTED`, `TRNAMT`, `TRNTYPE`, `NAME`, `MEMO`, `SIC` |
| Balance | `LEDGERBAL`: `BALAMT`, `DTASOF`. Ignore `AVAILBAL`. |

If the file has `INVSTMTMSGSRSV1`, say that investment files aren't supported yet and suggest a manual balance.

**Choosing the account.** I import from the account's own page, so there's nothing to choose. Warn if the file's last 4 digits match a different account. If they differ from this account's last import, ask me to confirm (a replaced card has a new number). Full account numbers never reach the database or interface, and the files themselves aren't kept.

**Import steps**
1. Hash the file. If it was imported before, say so and stop.
2. Parse it, and show a preview: account, date range, new and duplicate counts, and the balance in words ("You owe $512.40"), so a wrong sign is obvious.
3. On confirm, save everything in one database transaction. A failure saves no rows. The file itself isn't kept: the database has every field the app reads, and its hash.

**Conflicts**
- Same `FITID`, date and amount: skip as a duplicate.
- Same `FITID`, different date or amount: if the file lists both versions, they are two transactions, so add both. Otherwise ask: two transactions, use the new version, or keep the old one. Unused versions stay in the table with `replaced_by_id` set, so the same question isn't asked twice. A new version keeps the old one's category.
- Two imports with a balance for the same date: the newer import wins.

**Undo.** Removes the import, its balance, and any transactions no other import listed. If any of those have a category, say how many first.

**Credit card signs.** Negative means money owed. Warn if most transactions on a card are positive. If a real card reports its balance backwards, add a per-account setting then.

## Venmo import

Venmo only exports CSV, one statement a month. It's read into the same shape as a QFX file (`src/core/statement.ts`), so duplicates, conflicts, undo and history work the same way. The file's contents decide which reader it gets.

- **Layout.** Two title lines, a header, a row with only the beginning balance, the transactions, and a row with only the ending balance. No ending balance means the file is cut off: reject it.
- **Dates covered.** The file doesn't say, so the month comes from Venmo's file name. If the month wasn't over when the file was downloaded (the file's modified date, sent by the browser), coverage and the balance stop at that day. With no month in the name, use the first and last transactions and say so.
- **Transaction dates.** The first 10 characters of `Datetime`, with no time zone shift. One can land a day outside the month, so coverage stretches to include it.
- **Paid by a bank or card.** The Venmo balance never moves, so it's stored as two transactions: the payment, and a "Transfer from ..." for the same amount with `-funding` after its ID.
- **Names.** The name is the other person or shop, or the bank for a transfer. The note is the memo.
- **Not settled.** Only `Complete`, `Issued` and blank (refunds) count. The rest are left out, and the preview says how many.
- **Check.** Beginning balance plus transactions should equal the ending balance. If not, the preview shows the difference.
- **Same file twice.** Two quiet months can be identical files, so the hash includes the dates covered.
- **IDs** can be digits, or letters and digits. A spreadsheet that opens and saves the file shortens long numbers to `4.18E+18`, so reject those.

## Merchants

A merchant has my name for it, one or more patterns, and maybe a category.

- **Matching.** A pattern matches when it appears in the bank's name (or the memo, if there's no name) as whole words, ignoring case and punctuation. The longest matching pattern wins. A pattern belongs to one merchant.
- **Suggested pattern.** Drop payment service codes such as `SQ *`, words such as `DEBIT CARD PURCHASE`, and everything from the first number on, which is usually a store number, date or reference. I can change it, and I see what it matches before saving.
- **Linking.** Giving a new bank name the name of a merchant I already have links it to that merchant.
- **Categories.** A merchant's category goes to all of its transactions, past and future, with `category_source = 'rule'`. Anything `manual`, even "uncategorized", never changes. Changing or deleting the merchant updates or removes only the `rule` ones.
- Everything is worked out again after each import and each change to a merchant, so the order I do things in doesn't matter.

## Spending

- Each category counts once a month as its net amount, so a refund lowers what I spent instead of counting as income.
- Categories where `counts_as_flow` is 0 are left out.
- Uncategorized money counts, with what came in and what went out kept apart. The page says so, because card payments and transfers count twice until they're categorized.

## Daily history

A recorded balance is an "anchor", treated as the end-of-day balance.

**Import accounts**
- *Before or between anchors:* work backward from the next anchor. `balance(d) = anchor - sum(transactions posted after d, up to and including the anchor date)`.
- *After the last anchor:* add later transactions to it, then carry the result forward.
- *Coverage:* only work backward through dates covered by `imports` with no gaps, merging overlapping ranges. The earliest known day is the one before coverage starts. Across a gap between anchors, carry the earlier anchor forward and mark those days as estimated.
- *Late transactions:* a file downloaded at noon misses that afternoon. If a later file adds transactions to dates the earlier file covered (up to 7 days before its balance), include them in the earlier anchor.
- *Partial days:* the download day counts as covered only once another file covers it.
- *Short exports:* if the transactions stop up to 7 days before the balance date, still work backward, but mark the days as estimated.
- *Check:* when two anchors are joined by full coverage, the transactions between them should explain the difference. If they don't, show the amount on the account page.

**Manual accounts** carry the last value forward until the next one.

**Total** is the sum of every account with a known value that day. An account contributes nothing before its first known day or after `closed_on`. Mark both on the chart, and leave them out of the change figure, so adding a 401k doesn't look like a sudden gain.

**Worked example (make this a test).** Anchor: $2,543.17 on 2026-12-28. Coverage: 2026-12-26 to 2026-12-28.

| Date | Transactions that day | End-of-day balance |
|---|---|---|
| 2026-12-25 | not covered | $1,643.17 |
| 2026-12-26 | -$6.75 | $1,636.42 |
| 2026-12-27 | -$93.25 | $1,543.17 |
| 2026-12-28 | +$1,000.00 | $2,543.17 |

## Screens

1. **Home:** combined total, change over the selected range, chart (1M, 3M, 1Y, All), and accounts with balance and both dates. Flag accounts whose balance is more than 35 days old. Each has a link to its `update_url`.
2. **Account:** everything for one account, including updating it. Import accounts have a drop zone for files that says where the next export should start. Manual accounts have a balance form; for cards and loans I type the amount owed, and it's stored as negative. Below that: warnings and coverage gaps, transactions, balance history (with delete for manual balances), imports (with undo) and settings.
3. **Spending:** one month's spending and income by category, beside the month before, then a total for every month. A category opens its transactions from every account.
4. **Merchants:** bank names I haven't named yet, most used first, then the ones I have. A merchant can also be named from any transaction.
5. **Categories:** add, rename, describe and delete categories. Offers a starter set when there are none.
6. **Add account:** the only place accounts are created. It opens the new account's page.

**Style.** A terminal, drawing on Vim: Gruvbox colors (light and dark, following the system), and keys for the common actions. Wide windows get two columns instead of longer lines. `?` lists the keys. The keys matter most for categorizing after an import: Enter opens a type-to-find picker, choosing a category moves to the next uncategorized transaction, `.` repeats the last choice, and `m` names the merchant.

## API

| Method and path | Purpose |
|---|---|
| `GET /api/accounts` | Accounts with latest balance and last updated |
| `POST /api/accounts`, `PATCH /api/accounts/:id` | Create, edit, close |
| `GET /api/accounts/:id` | One account with balances, imports, gaps and warnings |
| `POST /api/balances`, `DELETE /api/balances/:id` | Save or delete manual balances |
| `POST /api/imports/preview` | Parse and report for one account, save nothing |
| `POST /api/imports`, `DELETE /api/imports/:id` | Save or undo an import |
| `GET /api/history?from=&to=` | Daily totals, by account, with estimated days marked |
| `GET /api/transactions?account=&category=&month=` | Paged list, filtered by account, category (or `none`) and month |
| `PATCH /api/transactions/:id` | Set the category |
| `GET`, `POST`, `PATCH`, `DELETE` on `/api/categories` | List (with how many transactions use each) and manage |
| `GET`, `POST`, `PATCH`, `DELETE` on `/api/merchants` | List (with the bank names that have no merchant) and manage |
| `GET /api/merchants/matches?pattern=` | What a pattern would match, before saving it |
| `GET /api/spending?month=` | One month by category, and totals for every month |

**Local security.** Any website open in the browser can try to reach a local server. Reject requests whose `Host` isn't `localhost` or `127.0.0.1` on the app's port, reject changes from any other `Origin`, and don't enable CORS. Limit upload size. Render bank text as text, never HTML.

## Leaving room for AI

**Built: tools for a local model.** `src/server/mcp.ts` is an MCP server that a chat app on this computer (such as LM Studio) starts over stdin and stdout. There's no port, and it stays out of the web app. `npm run chat` opens it in Pi with a local Ollama model, no other tools and no saved chats, and refuses cloud models.

| Tool | Changes anything? |
|---|---|
| `list_categories`, `list_merchants`, `list_unnamed_merchants`, `find_transactions`, `get_spending` | No |
| `add_categories`, `save_merchants`, `categorize_transactions` | Yes, only with `--allow-changes` |

- Read-only by default, with the database opened read-only.
- It backs up before the first change of each session, and changes nothing if that fails.
- It can't delete, run SQL, change a merchant's existing category, take transactions from a merchant I already have, or touch a category marked `manual`.
- What it sets on a transaction is marked `llm`. That beats the merchant's category, because it's about one purchase, but never mine. Bank names it links are marked `llm` too.

**Later, if it's worth it.** Keep the boundaries clean until then.

- **Kev** (local decision model) returns probabilities for typed questions and doesn't write text. Uses: choosing one category, and whether two merchants match.
- It would run as a separate local program, reached through one adapter, with the address in config. The app must work fully without any model.
- Low-confidence results go to a review list. Set the cutoff by testing against my own `manual` labels.
- Merchant lookup order: check `merchant_aliases` (see Merchants), and only then ask a model.
- If the tools can't answer enough questions, let the model write SQL. Use a read-only connection with a time limit, and show the query beside the answer.

## Build order

Finish and test each phase before the next.

| Phase | Build | Done when |
|---|---|---|
| 0. Setup | Repo, scripts, migrations, `DATA_DIR`, `AGENTS.md` | One command starts the app, and it refuses connections from another device |
| 1. Parser | Parser, fixtures, `npm run inspect` | Every fixture parses, and my real files work through `inspect` |
| 2. Accounts and balances | Account screens, manual entry, total, dates and stale flags | I can enter every account and the total is right |
| 3. Import | Preview, save, conflicts, undo | Importing a file twice, or overlapping files, adds no duplicates |
| 4. History | Calculation and chart | The worked example passes and real balances match the bank |
| 5. Finish | Coverage gaps, `npm run backup` | A backup restores into an empty `DATA_DIR` |
| 6. Categories | Manage them, and set them from the transaction list | I can categorize a month of transactions, and a corrected transaction keeps its category |
| 7. Merchants and rules | Clean up names, group them into merchants, and apply a merchant's category to all of its transactions, including future imports | New imports arrive mostly categorized, and nothing I set by hand changes |
| 8. Spending | Spending and income by category and month, leaving out categories where `counts_as_flow` is 0 | A month's total matches adding it up by hand |

`npm run inspect <file>` prints the tag structure and counts with every value masked, plus safe facts such as the balance's sign and the days between dates, so the output is safe to share. npm echoes the file name first, so copy only what's below the "Safe to share" line. It is built early because banks vary, and real files are the biggest unknown.

`npm run backup [folder]` (default `DATA_DIR/backups`) makes a consistent copy of the database (`VACUUM INTO`), which is everything the app needs. Don't copy a live database file directly.

**Fixtures to create:** OFX 1.x checking, OFX 2.x savings, credit card with a positive balance owed, everything on one line, two accounts in one file (rejected), two overlapping date ranges, a reused `FITID`, a Windows-1252 merchant name, and a Venmo statement.

## Starting prompt for Claude Code

> Read PLAN.md. Turn "Rules that don't bend" into an AGENTS.md, then build Phase 0 only. Before writing code, tell me about anything in the plan that looks wrong or unclear. Never read files in ~/.hacksaw-hub-money or any real QFX file.

Also add a rule to Claude Code's permission settings that denies reading `~/.hacksaw-hub-money`. Check the current docs for the syntax.

## Before starting

- [ ] Download the longest QFX history each bank allows, and keep it outside the repo
- [ ] Collect the export or balance page link for each account
- [ ] List manual accounts with today's balances
- [ ] Confirm disk encryption is on (FileVault or BitLocker)
