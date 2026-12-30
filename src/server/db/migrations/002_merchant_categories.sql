-- Transactions from this merchant get this category, unless I picked one myself.
ALTER TABLE merchants ADD COLUMN category_id INTEGER REFERENCES categories(id);
