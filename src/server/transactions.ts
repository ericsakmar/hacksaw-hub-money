import { monthFlow, type FlowRow } from '../core/spending.ts'
import { suggestPattern } from '../core/merchants.ts'
import type { Spending, Transaction, TransactionPage } from '../shared/api.ts'
import type { Db } from './db/open.ts'

export interface TransactionFilter {
  accountId?: number | null
  /** An id, 'none' for uncategorized, or null for everything. */
  category?: number | 'none' | null
  /** YYYY-MM */
  month?: string | null
  from?: string
  to?: string
  /** Part of the merchant's name or the bank's. */
  text?: string
}

export function listTransactions(db: Db, filter: TransactionFilter, limit: number, offset: number): TransactionPage {
  const { accountId, category, month, from: first, to: last, text } = filter
  const conditions = ['t.replaced_by_id IS NULL']
  const params: (string | number)[] = []
  const where = (sql: string, ...values: (string | number)[]) => {
    conditions.push(sql)
    params.push(...values)
  }
  if (accountId) where('t.account_id = ?', accountId)
  if (month) where('t.posted_on BETWEEN ? AND ?', `${month}-01`, `${month}-31`)
  if (category === 'none') where('t.category_id IS NULL')
  else if (category) where('t.category_id = ?', category)
  if (first) where('t.posted_on >= ?', first)
  if (last) where('t.posted_on <= ?', last)
  if (text?.trim()) {
    const like = `%${text.trim().replace(/[\\%_]/g, '\\$&')}%`
    where(
      `(t.raw_name LIKE ? ESCAPE '\\' OR t.raw_memo LIKE ? ESCAPE '\\'
        OR t.merchant_id IN (SELECT id FROM merchants WHERE name LIKE ? ESCAPE '\\'))`,
      like, like, like,
    )
  }

  const from = `FROM transactions t WHERE ${conditions.join(' AND ')}`
  const rows = db
    .prepare(
      `SELECT t.id, t.posted_on AS postedOn, t.amount_cents AS cents, t.raw_name AS name, t.raw_memo AS memo,
              t.raw_type AS type, t.category_id AS categoryId, t.category_source AS categorySource, t.merchant_id AS merchantId,
              (SELECT name FROM merchants WHERE id = t.merchant_id) AS merchantName,
              (SELECT name FROM accounts WHERE id = t.account_id) AS accountName
       ${from} ORDER BY t.posted_on DESC, t.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as Omit<Transaction, 'suggestedPattern'>[]
  const sums = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(t.amount_cents), 0) AS cents ${from}`).get(...params)
  return {
    ...(sums as { total: number; cents: number }),
    transactions: rows.map((t) => ({ ...t, suggestedPattern: suggestPattern(t.name ?? t.memo ?? '') })),
  }
}

/** One month's spending and income, and totals for every month. Defaults to the latest month. */
export function spending(db: Db, month: string | null): Spending {
  const rows = db
    .prepare(
      `SELECT substr(t.posted_on, 1, 7) AS month, t.category_id AS categoryId, c.name, SUM(t.amount_cents) AS cents,
              COUNT(*) AS transactions
       FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.replaced_by_id IS NULL AND COALESCE(c.counts_as_flow, 1) = 1 AND t.amount_cents <> 0
       GROUP BY 1, 2, t.amount_cents < 0`,
    )
    .all() as FlowRow[]
  const latest = rows.reduce<string | null>((max, r) => (!max || r.month > max ? r.month : max), null)
  const chosen = month ?? latest
  return { month: chosen, ...(chosen ? monthFlow(rows, chosen) : { spent: [], earned: [], months: [] }) }
}
