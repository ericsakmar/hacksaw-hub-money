import { z } from 'zod'
import { addDays, daysBetween, minDate } from '../core/dates.ts'
import { accountHistory, findGaps, totalHistory, type AccountHistory } from '../core/history.ts'
import { completeCoverage, historyInput, type LedgerImport } from '../core/ledger.ts'
import {
  STALE_DAYS,
  type Account,
  type AccountDetail,
  type AccountSummary,
  type accountSchema,
  type balancesSchema,
  type HistoryResponse,
  type Transaction,
  type TransactionPage,
} from '../shared/api.ts'
import type { Db } from './db/open.ts'
import { AppError } from './errors.ts'

type AccountValues = z.output<typeof accountSchema>

const COLUMNS = `id, name, institution, kind, update_method AS updateMethod, update_url AS updateUrl,
  closed_on AS closedOn, notes`

export function getAccount(db: Db, id: number): Account {
  const row = db.prepare(`SELECT ${COLUMNS} FROM accounts WHERE id = ?`).get(id) as Account | undefined
  if (!row) throw new AppError(404, 'That account does not exist.')
  return row
}

function allAccounts(db: Db): Account[] {
  return db.prepare(`SELECT ${COLUMNS} FROM accounts ORDER BY name COLLATE NOCASE, id`).all() as Account[]
}

export function createAccount(db: Db, a: AccountValues): number {
  return Number(
    db
      .prepare(
        `INSERT INTO accounts (name, institution, kind, update_method, update_url, closed_on, notes)
         VALUES (@name, @institution, @kind, @updateMethod, @updateUrl, @closedOn, @notes)`,
      )
      .run(a).lastInsertRowid,
  )
}

export function updateAccount(db: Db, id: number, a: AccountValues): void {
  const current = getAccount(db, id)
  if (a.updateMethod !== current.updateMethod) {
    const used = db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM balances WHERE account_id = @id)
             OR EXISTS (SELECT 1 FROM imports WHERE account_id = @id)`,
      )
      .pluck()
      .get({ id })
    if (used) throw new AppError(409, "This account already has balances, so how it's updated can't change.")
  }
  db.prepare(
    `UPDATE accounts SET name = @name, institution = @institution, kind = @kind, update_method = @updateMethod,
       update_url = @updateUrl, closed_on = @closedOn, notes = @notes WHERE id = @id`,
  ).run({ ...a, id })
}

interface Loaded {
  account: Account
  imports: (LedgerImport & { last4: string | null; fileName: string; importedAt: string })[]
  balances: {
    id: number
    asOf: string
    cents: number
    importId: number | null
    recordedAt: string
    current: boolean
  }[]
  history: AccountHistory
}

function load(db: Db, account: Account): Loaded {
  const imports = db
    .prepare(
      `SELECT id, start_on AS startOn, end_on AS endOn, downloaded_on AS downloadedOn, last4,
              file_name AS fileName, imported_at AS importedAt
       FROM imports WHERE account_id = ? ORDER BY id`,
    )
    .all(account.id) as Loaded['imports']
  const balances = (
    db
      .prepare(
        `SELECT id, as_of AS asOf, amount_cents AS cents, import_id AS importId, recorded_at AS recordedAt,
                id IN (SELECT id FROM current_balances) AS current
         FROM balances WHERE account_id = ? ORDER BY as_of DESC, id DESC`,
      )
      .all(account.id) as (Omit<Loaded['balances'][number], 'current'> & { current: number })[]
  ).map((b) => ({ ...b, current: b.current === 1 }))
  const transactions = (
    db
      .prepare(
        `SELECT t.id, t.posted_on AS postedOn, t.amount_cents AS cents, t.replaced_by_id AS replacedById,
                json_group_array(l.import_id) AS importIds
         FROM transactions t JOIN import_transactions l ON l.transaction_id = t.id
         WHERE t.account_id = ? GROUP BY t.id`,
      )
      .all(account.id) as { id: number; postedOn: string; cents: number; replacedById: number | null; importIds: string }[]
  ).map((t) => ({ ...t, importIds: JSON.parse(t.importIds) as number[] }))

  const input = historyInput(
    { method: account.updateMethod, closedOn: account.closedOn },
    imports,
    balances,
    transactions,
  )
  return { account, imports, balances, history: accountHistory(input) }
}

function summarize({ account, imports, balances, history }: Loaded, today: string): AccountSummary {
  const balanceAsOf = balances[0]?.asOf ?? null
  const updates =
    account.updateMethod === 'import' ? imports.map((i) => i.importedAt) : balances.map((b) => b.recordedAt)
  const through = imports
    .filter((i) => i.endOn)
    .map((i) => (i.downloadedOn ? minDate(i.endOn!, i.downloadedOn) : i.endOn!))
  return {
    ...account,
    last4: imports.findLast((i) => i.last4)?.last4 ?? null,
    balanceCents: history.at(today)?.cents ?? null,
    balanceAsOf,
    updatedAt: updates.sort().at(-1) ?? null,
    transactionsThrough: through.sort().at(-1) ?? null,
    stale: !account.closedOn && (!balanceAsOf || daysBetween(balanceAsOf, today) > STALE_DAYS),
    issues: findGaps(completeCoverage(imports)).length + history.mismatches.length,
  }
}

export function listAccounts(db: Db, today: string): AccountSummary[] {
  return allAccounts(db).map((a) => summarize(load(db, a), today))
}

export function accountDetail(db: Db, id: number, today: string): AccountDetail {
  const loaded = load(db, getAccount(db, id))
  const counts = new Map(
    db
      .prepare('SELECT import_id, COUNT(*) FROM import_transactions GROUP BY import_id')
      .raw()
      .all() as [number, number][],
  )
  const categorized = new Map(
    db
      .prepare(
        `SELECT import_id, COUNT(*) FROM (
           SELECT MIN(import_id) AS import_id, transaction_id FROM import_transactions
           GROUP BY transaction_id HAVING COUNT(*) = 1
         ) JOIN transactions t ON t.id = transaction_id
         WHERE t.account_id = ? AND t.category_id IS NOT NULL
         GROUP BY import_id`,
      )
      .raw()
      .all(id) as [number, number][],
  )
  return {
    ...summarize(loaded, today),
    balances: loaded.balances.filter((b) => b.current).map(({ current: _, ...b }) => b),
    imports: loaded.imports
      .map((i) => ({
        id: i.id,
        fileName: i.fileName,
        importedAt: i.importedAt,
        startOn: i.startOn,
        endOn: i.endOn,
        transactions: counts.get(i.id) ?? 0,
        categorized: categorized.get(i.id) ?? 0,
      }))
      .reverse(),
    gaps: findGaps(completeCoverage(loaded.imports)),
    mismatches: loaded.history.mismatches,
  }
}

export function saveBalances(db: Db, input: z.output<typeof balancesSchema>, today: string): void {
  if (input.asOf > today) throw new AppError(400, "A balance can't be dated in the future.")
  const save = db.prepare(
    `INSERT INTO balances (account_id, as_of, amount_cents, recorded_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (account_id, as_of) WHERE import_id IS NULL
     DO UPDATE SET amount_cents = excluded.amount_cents, recorded_at = excluded.recorded_at`,
  )
  const now = new Date().toISOString()
  db.transaction(() => {
    for (const e of input.entries) {
      const account = getAccount(db, e.accountId)
      if (account.updateMethod !== 'manual') {
        throw new AppError(400, `${account.name} is updated by importing files, not by hand.`)
      }
      save.run(e.accountId, input.asOf, e.cents, now)
    }
  })()
}

export function deleteBalance(db: Db, id: number): void {
  const importId = db.prepare('SELECT import_id FROM balances WHERE id = ?').pluck().get(id)
  if (importId === undefined) throw new AppError(404, 'That balance does not exist.')
  if (importId !== null) throw new AppError(409, 'This balance came from a file. Undo the import instead.')
  db.prepare('DELETE FROM balances WHERE id = ?').run(id)
}

export function history(db: Db, from: string | null, to: string): HistoryResponse {
  const accounts = allAccounts(db).map((a) => load(db, a))
  const known = accounts.map((a) => a.history.firstKnown).filter((d) => d !== null && d <= to) as string[]
  const start = from ?? (known.length ? known.reduce(minDate) : addDays(to, -30))
  if (start > to) throw new AppError(400, 'The start date is after the end date.')
  const total = totalHistory(
    accounts.map((a) => ({ id: a.account.id, closedOn: a.account.closedOn, history: a.history })),
    start,
    to,
  )
  const names = new Map(accounts.map((a) => [a.account.id, a.account.name]))
  const named = <T extends { accountId: number }>(x: T) => ({ ...x, name: names.get(x.accountId)! })
  return {
    from: start,
    to,
    days: total.days,
    byAccount: total.byAccount.map(named),
    events: total.events.map(named),
    changeCents: total.changeCents,
  }
}

/** `category` is an id, 'none' for uncategorized, or null for everything. */
export function listTransactions(
  db: Db,
  accountId: number,
  limit: number,
  offset: number,
  category: number | 'none' | null = null,
): TransactionPage {
  getAccount(db, accountId)
  const match = category === null ? '' : category === 'none' ? 'AND category_id IS NULL' : 'AND category_id = @category'
  const where = `FROM transactions WHERE account_id = @accountId AND replaced_by_id IS NULL ${match}`
  const params = { accountId, ...(typeof category === 'number' ? { category } : {}) }
  const rows = db
    .prepare(
      `SELECT id, posted_on AS postedOn, amount_cents AS cents, raw_name AS name, raw_memo AS memo, raw_type AS type,
              category_id AS categoryId
       ${where} ORDER BY posted_on DESC, id DESC LIMIT @limit OFFSET @offset`,
    )
    .all({ ...params, limit, offset }) as Transaction[]
  return {
    total: db.prepare(`SELECT COUNT(*) ${where}`).pluck().get(params) as number,
    transactions: rows,
  }
}
