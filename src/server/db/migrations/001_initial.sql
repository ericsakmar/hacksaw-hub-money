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
  sha256        TEXT NOT NULL UNIQUE,            -- same file twice does nothing
  last4         TEXT,                            -- of the account number, to catch a wrong account
  start_on      TEXT,                            -- DTSTART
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
