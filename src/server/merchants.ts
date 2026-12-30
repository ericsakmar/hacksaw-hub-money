import type { z } from 'zod'
import { friendlyName, merchantMatcher, normalizeName, suggestPattern, type Alias } from '../core/merchants.ts'
import type { Merchant, MerchantMatches, merchantSchema, Merchants } from '../shared/api.ts'
import type { Db } from './db/open.ts'
import { AppError } from './errors.ts'

type MerchantValues = z.output<typeof merchantSchema>
type Row = { id: number; text: string | null; merchantId: number | null }

const BANK_NAME = 'COALESCE(raw_name, raw_memo)'

const aliases = (db: Db) =>
  db.prepare('SELECT pattern, merchant_id AS merchantId FROM merchant_aliases').all() as Alias[]

/**
 * Works out every transaction's merchant, then gives it that merchant's category. Safe to run
 * any time. Categories I picked myself (or cleared) are marked manual and never change.
 */
export function applyMerchants(db: Db): void {
  const match = merchantMatcher(aliases(db))
  const rows = db.prepare(`SELECT id, ${BANK_NAME} AS text, merchant_id AS merchantId FROM transactions`).all() as Row[]
  const set = db.prepare('UPDATE transactions SET merchant_id = ? WHERE id = ?')
  for (const row of rows) {
    const merchantId = match(row.text)
    if (merchantId !== row.merchantId) set.run(merchantId, row.id)
  }
  db.prepare(
    `UPDATE transactions SET category_id = m.category_id, category_source = 'rule', category_confidence = NULL
     FROM merchants m
     WHERE m.id = transactions.merchant_id AND m.category_id IS NOT NULL
       AND (transactions.category_source IS NULL OR transactions.category_source = 'rule')
       AND transactions.category_id IS NOT m.category_id`,
  ).run()
  db.prepare(
    `UPDATE transactions SET category_id = NULL, category_source = NULL
     WHERE category_source = 'rule' AND NOT EXISTS
       (SELECT 1 FROM merchants m WHERE m.id = transactions.merchant_id AND m.category_id IS NOT NULL)`,
  ).run()
}

export function listMerchants(db: Db): Merchants {
  const patterns = Map.groupBy(aliases(db), (a) => a.merchantId)
  const merchants = (
    db
      .prepare(
        `SELECT m.id, m.name, m.category_id AS categoryId, COUNT(t.id) AS transactions
         FROM merchants m LEFT JOIN transactions t ON t.merchant_id = m.id AND t.replaced_by_id IS NULL
         GROUP BY m.id ORDER BY m.name COLLATE NOCASE`,
      )
      .all() as Omit<Merchant, 'patterns'>[]
  ).map((m) => ({ ...m, patterns: (patterns.get(m.id) ?? []).map((a) => a.pattern).sort() }))

  const unnamed = unnamedMerchants(db)
  return { merchants, unnamed: unnamed.slice(0, 50), unnamedTotal: unnamed.length }
}

/** Bank names with no merchant yet, grouped by what they seem to share, most used first. */
export function unnamedMerchants(db: Db): Merchants['unnamed'] {
  const names = db
    .prepare(
      `SELECT ${BANK_NAME} AS name, COUNT(*) AS count, SUM(amount_cents) AS cents FROM transactions
       WHERE merchant_id IS NULL AND replaced_by_id IS NULL AND ${BANK_NAME} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`,
    )
    .all() as { name: string; count: number; cents: number }[]
  return [...Map.groupBy(names, (n) => suggestPattern(n.name))]
    .map(([pattern, group]) => ({
      pattern,
      name: friendlyName(pattern),
      example: group[0]!.name,
      transactions: group.reduce((sum, n) => sum + n.count, 0),
      cents: group.reduce((sum, n) => sum + n.cents, 0),
    }))
    .sort((a, b) => b.transactions - a.transactions)
}

/** What a merchant would match if it had these patterns. */
export function previewMatches(db: Db, patterns: string[], merchantId: number | null): MerchantMatches {
  const cleaned = patterns.map(normalizeName).filter(Boolean)
  const match = merchantMatcher([
    ...aliases(db).filter((a) => a.merchantId !== merchantId && !cleaned.includes(a.pattern)),
    ...cleaned.map((pattern) => ({ pattern, merchantId: 0 })),
  ])
  const names = (
    db
      .prepare(
        `SELECT ${BANK_NAME} AS name, COUNT(*) AS transactions FROM transactions
         WHERE replaced_by_id IS NULL GROUP BY 1 ORDER BY 2 DESC, 1`,
      )
      .all() as { name: string | null; transactions: number }[]
  ).filter((n): n is { name: string; transactions: number } => match(n.name) === 0)
  return {
    transactions: names.reduce((sum, n) => sum + n.transactions, 0),
    names: names.slice(0, 6),
    moreNames: Math.max(0, names.length - 6),
  }
}

/** Another merchant that would lose transactions if these patterns were added, if there is one. */
export function takenFrom(db: Db, patterns: string[], merchantId: number | null): string | null {
  const cleaned = patterns.map(normalizeName)
  const match = merchantMatcher([...aliases(db), ...cleaned.map((pattern) => ({ pattern, merchantId: 0 }))])
  const named = db
    .prepare(
      `SELECT DISTINCT ${BANK_NAME} AS text, m.name FROM transactions t JOIN merchants m ON m.id = t.merchant_id WHERE m.id IS NOT ?`,
    )
    .all(merchantId) as { text: string; name: string }[]
  return named.find((n) => match(n.text) === 0)?.name ?? null
}

export const findMerchant = (db: Db, name: string) =>
  db.prepare('SELECT id, category_id AS categoryId FROM merchants WHERE name = ? COLLATE NOCASE').get(name) as
    | { id: number; categoryId: number | null }
    | undefined

const byName = (db: Db, name: string) => findMerchant(db, name)?.id

function check(db: Db, m: MerchantValues, id: number | undefined): string[] {
  if (m.categoryId !== null && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(m.categoryId)) {
    throw new AppError(404, 'That category does not exist.')
  }
  const patterns = [...new Set(m.patterns.map(normalizeName).filter(Boolean))]
  if (!patterns.length) throw new AppError(400, "Enter at least one bank name to match.")
  const owner = db.prepare(
    `SELECT m.name FROM merchant_aliases a JOIN merchants m ON m.id = a.merchant_id WHERE a.pattern = ? AND m.id IS NOT ?`,
  ).pluck()
  for (const pattern of patterns) {
    const taken = owner.get(pattern, id ?? null)
    if (taken) throw new AppError(409, `"${pattern}" already belongs to ${taken}.`)
  }
  return patterns
}

const ADD_ALIAS = "INSERT INTO merchant_aliases (pattern, merchant_id, source) VALUES (?, ?, ?) ON CONFLICT DO NOTHING"

/** Creates a merchant. If I already have one by that name, links these bank names to it instead. */
export function addMerchant(db: Db, m: MerchantValues, source: 'manual' | 'llm' = 'manual'): void {
  db.transaction(() => {
    let id = byName(db, m.name)
    const patterns = check(db, m, id)
    if (id === undefined) {
      id = Number(db.prepare('INSERT INTO merchants (name, category_id) VALUES (?, ?)').run(m.name, m.categoryId).lastInsertRowid)
    } else if (m.categoryId !== null) {
      db.prepare('UPDATE merchants SET category_id = ? WHERE id = ?').run(m.categoryId, id)
    }
    for (const pattern of patterns) db.prepare(ADD_ALIAS).run(pattern, id, source)
    applyMerchants(db)
  })()
}

export function updateMerchant(db: Db, id: number, m: MerchantValues): void {
  db.transaction(() => {
    requireMerchant(db, id)
    const patterns = check(db, m, id)
    if ((byName(db, m.name) ?? id) !== id) throw new AppError(409, `There's already a merchant called ${m.name}.`)
    db.prepare('UPDATE merchants SET name = ?, category_id = ? WHERE id = ?').run(m.name, m.categoryId, id)
    db.prepare('DELETE FROM merchant_aliases WHERE merchant_id = ?').run(id)
    for (const pattern of patterns) db.prepare(ADD_ALIAS).run(pattern, id, 'manual')
    applyMerchants(db)
  })()
}

/** Its transactions go back to the bank's name, and lose the category it gave them. */
export function deleteMerchant(db: Db, id: number): void {
  db.transaction(() => {
    requireMerchant(db, id)
    db.prepare('DELETE FROM merchant_aliases WHERE merchant_id = ?').run(id)
    applyMerchants(db)
    db.prepare('DELETE FROM merchants WHERE id = ?').run(id)
  })()
}

function requireMerchant(db: Db, id: number): void {
  if (!db.prepare('SELECT 1 FROM merchants WHERE id = ?').get(id)) throw new AppError(404, 'That merchant does not exist.')
}
