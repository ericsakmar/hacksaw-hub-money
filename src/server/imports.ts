import { createHash } from 'node:crypto'
import { daysBetween } from '../core/dates.ts'
import { readStatement } from '../core/read.ts'
import { FileError, keyOf, type Statement, type StatementTransaction } from '../core/statement.ts'
import type { Conflict, ImportPreview, Resolution } from '../shared/api.ts'
import { getAccount } from './accounts.ts'
import { copyCategory } from './categories.ts'
import type { Db } from './db/open.ts'
import { AppError } from './errors.ts'
import { applyMerchants } from './merchants.ts'

interface ExistingRow {
  id: number
  bankId: string
  postedOn: string
  cents: number
  name: string | null
  replacedById: number | null
}

interface Comparison {
  added: StatementTransaction[]
  duplicates: ExistingRow[]
  conflicts: { key: string; incoming: StatementTransaction; existing: ExistingRow }[]
  /** Rows we have on days this file covers, that it doesn't list. */
  missing: number
}

/**
 * Venmo statements have no dates inside, so two quiet months can be identical files.
 * The dates they cover tell them apart.
 */
function hashOf(bytes: Uint8Array, file: Statement): string {
  const hash = createHash('sha256').update(bytes)
  if (file.format === 'venmo') hash.update(`\n${file.startOn} ${file.endOn}`)
  return hash.digest('hex')
}

export interface UploadedFile {
  name: string
  bytes: Uint8Array
  /** The day it was downloaded. Only used when the file itself doesn't say. */
  downloadedOn: string
}

function parse({ name, bytes, downloadedOn }: UploadedFile): Statement {
  try {
    return readStatement(bytes, name, downloadedOn)
  } catch (e) {
    if (e instanceof FileError) throw new AppError(400, e.message)
    throw e
  }
}

function compare(db: Db, accountId: number, file: Statement): Comparison {
  const rows = db
    .prepare(
      `SELECT id, bank_id AS bankId, posted_on AS postedOn, amount_cents AS cents, raw_name AS name,
              replaced_by_id AS replacedById
       FROM transactions WHERE account_id = ? ORDER BY id`,
    )
    .all(accountId) as ExistingRow[]
  const exact = new Map(rows.map((r) => [keyOf(r), r]))
  const inFile = new Set(file.transactions.map(keyOf))
  // If the file also lists the version we have, the bank says both are real.
  const rivals = new Map(rows.filter((r) => r.replacedById === null && !inFile.has(keyOf(r))).map((r) => [r.bankId, r]))

  const result: Comparison = { added: [], duplicates: [], conflicts: [], missing: 0 }
  for (const t of file.transactions) {
    const key = keyOf(t)
    const same = exact.get(key)
    const rival = rivals.get(t.bankId)
    if (same) result.duplicates.push(same)
    else if (rival) result.conflicts.push({ key, incoming: t, existing: rival })
    else result.added.push(t)
  }
  const conflicted = new Set(result.conflicts.map((c) => c.existing.id))
  result.missing = rows.filter(
    (r) =>
      r.replacedById === null && !inFile.has(keyOf(r)) && !conflicted.has(r.id) &&
      file.startOn && file.endOn && r.postedOn >= file.startOn && r.postedOn <= file.endOn,
  ).length
  return result
}

function findBefore(db: Db, hash: string): ImportPreview['alreadyImported'] {
  return (
    (db
      .prepare(
        `SELECT a.name AS accountName, i.imported_at AS importedAt
         FROM imports i JOIN accounts a ON a.id = i.account_id WHERE i.sha256 = ?`,
      )
      .get(hash) as ImportPreview['alreadyImported'] | undefined) ?? null
  )
}

function latestLast4(db: Db): { accountId: number; last4: string }[] {
  return db
    .prepare(
      `SELECT account_id AS accountId, last4 FROM imports
       WHERE id IN (SELECT MAX(id) FROM imports WHERE last4 IS NOT NULL GROUP BY account_id)`,
    )
    .all() as { accountId: number; last4: string }[]
}

function importAccount(db: Db, id: number) {
  const account = getAccount(db, id)
  if (account.updateMethod !== 'import') {
    throw new AppError(400, `${account.name} is updated by hand, so it can't take files.`)
  }
  return account
}

/** Reports what an import would do. Saves nothing. */
export function previewImport(db: Db, upload: UploadedFile, accountId: number): ImportPreview {
  const account = importAccount(db, accountId)
  const file = parse(upload)
  const c = compare(db, accountId, file)
  const known = latestLast4(db)
  const previous = known.find((k) => k.accountId === accountId)?.last4
  const warnings: string[] = []

  const lookalike = known.find((k) => k.accountId !== accountId && k.last4 === file.last4)
  if (lookalike && previous !== file.last4) {
    warnings.push(
      `This file ends in ${file.last4}, the same as ${getAccount(db, lookalike.accountId).name}. ` +
        `Check that it belongs in ${account.name}.`,
    )
  }
  if (file.isCard !== (account.kind === 'credit')) {
    warnings.push(
      file.isCard
        ? `This is a credit card file, but ${account.name} isn't a credit card.`
        : `${account.name} is a credit card, but this file is for a bank account.`,
    )
  }
  if (c.missing) {
    warnings.push(
      `${count(c.missing, 'transaction')} you already have on these dates ${c.missing === 1 ? "isn't" : "aren't"} in this file. ` +
        'If the bank changed their IDs, this import will add them again.',
    )
  }

  const { balance, endOn, transactions } = file
  if (!balance) warnings.push("This file has no balance, so it won't update the account's value.")
  else if (endOn && daysBetween(endOn, balance.asOf) > 7) {
    warnings.push(
      `The balance is from ${balance.asOf}, but the transactions stop at ${endOn}. ` +
        "History can't be worked out until you also import the days between.",
    )
  }
  if (file.isCard && transactions.filter((t) => t.cents > 0).length > transactions.length / 2) {
    warnings.push('Most transactions here are positive. Purchases should be negative, so this bank may have them backwards.')
  }
  if (file.startAdjusted) {
    warnings.push("The bank's start date is long before the first transaction, so coverage starts at the first transaction.")
  }
  if (file.repeated) warnings.push(`${count(file.repeated, 'transaction')} listed twice in this file will be counted once.`)
  warnings.push(...file.warnings)

  return {
    fileName: upload.name,
    format: file.format,
    alreadyImported: findBefore(db, hashOf(upload.bytes, file)),
    isCard: file.isCard,
    last4: file.last4,
    startOn: file.startOn,
    endOn,
    balance,
    transactions: transactions.length,
    added: c.added.length,
    duplicates: c.duplicates.length,
    conflicts: c.conflicts.map(
      ({ key, incoming, existing }): Conflict => ({
        key,
        incoming: { postedOn: incoming.postedOn, cents: incoming.cents, name: incoming.name },
        existing: { postedOn: existing.postedOn, cents: existing.cents, name: existing.name },
      }),
    ),
    previousLast4: previous && file.last4 && previous !== file.last4 ? previous : null,
    warnings,
  }
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

export interface SaveOptions {
  accountId: number
  resolutions: Record<string, Resolution>
  /** I've confirmed the account even though the last 4 digits changed. */
  confirmedAccount: boolean
}

export function saveImport(db: Db, upload: UploadedFile, options: SaveOptions): number {
  const { accountId, resolutions } = options
  importAccount(db, accountId)
  const file = parse(upload)
  const hash = hashOf(upload.bytes, file)
  const before = findBefore(db, hash)
  if (before) throw new AppError(409, `This file was already imported into ${before.accountName}.`)
  const previous = latestLast4(db).find((k) => k.accountId === accountId)?.last4
  if (previous && file.last4 && previous !== file.last4 && !options.confirmedAccount) {
    throw new AppError(409, `This file ends in ${file.last4}, but the account's last import ended in ${previous}.`)
  }

  return db.transaction(() => {
    const now = new Date().toISOString()
    const importId = Number(
      db
        .prepare(
          `INSERT INTO imports (account_id, file_name, sha256, last4, start_on, end_on, downloaded_on, imported_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(accountId, upload.name, hash, file.last4, file.startOn, file.endOn, file.downloadedOn, now).lastInsertRowid,
    )
    const insert = db.prepare(
      `INSERT INTO transactions (account_id, bank_id, posted_on, amount_cents, raw_type, raw_name, raw_memo, sic)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    const list = db.prepare('INSERT INTO import_transactions (import_id, transaction_id) VALUES (?, ?)')
    const replace = db.prepare('UPDATE transactions SET replaced_by_id = ? WHERE id = ?')
    const add = (t: StatementTransaction) => {
      const row = insert.run(accountId, t.bankId, t.postedOn, t.cents, t.type, t.name, t.memo, t.sic)
      list.run(importId, row.lastInsertRowid)
      return Number(row.lastInsertRowid)
    }

    const c = compare(db, accountId, file)
    c.duplicates.forEach((row) => list.run(importId, row.id))
    c.added.forEach(add)
    for (const { key, incoming, existing } of c.conflicts) {
      const choice = resolutions[key]
      if (!choice) throw new AppError(409, 'Some transactions still need a decision.')
      const id = add(incoming)
      if (choice === 'new') {
        replace.run(id, existing.id)
        copyCategory(db, existing.id, id)
      }
      if (choice === 'old') replace.run(existing.id, id)
    }
    applyMerchants(db)
    if (file.balance) {
      db.prepare(
        'INSERT INTO balances (account_id, as_of, amount_cents, import_id, recorded_at) VALUES (?, ?, ?, ?, ?)',
      ).run(accountId, file.balance.asOf, file.balance.cents, importId, now)
    }
    return importId
  })()
}

/** Removes an import and whatever only it brought in. */
export function undoImport(db: Db, id: number): void {
  db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM imports WHERE id = ?').get(id)) {
      throw new AppError(404, 'That import does not exist.')
    }
    const orphans = `(SELECT transaction_id FROM import_transactions GROUP BY transaction_id
                      HAVING MIN(import_id) = @id AND MAX(import_id) = @id)`
    db.prepare(
      `UPDATE transactions SET replaced_by_id = NULL WHERE id IN ${orphans} OR replaced_by_id IN ${orphans}`,
    ).run({ id })
    db.prepare(`DELETE FROM transaction_tags WHERE transaction_id IN ${orphans}`).run({ id })
    const ids = db.prepare(`SELECT transaction_id FROM ${orphans}`).pluck().all({ id }) as number[]
    db.prepare('DELETE FROM import_transactions WHERE import_id = ?').run(id)
    const remove = db.prepare('DELETE FROM transactions WHERE id = ?')
    ids.forEach((t) => remove.run(t))
    db.prepare('DELETE FROM balances WHERE import_id = ?').run(id)
    db.prepare('DELETE FROM imports WHERE id = ?').run(id)
  })()
}
