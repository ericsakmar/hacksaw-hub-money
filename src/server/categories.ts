import type { z } from 'zod'
import type { categorySchema, Category } from '../shared/api.ts'
import type { Db } from './db/open.ts'
import { AppError } from './errors.ts'

export function listCategories(db: Db): Category[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.description, c.counts_as_flow AS countsAsFlow, COUNT(t.id) AS transactions
       FROM categories c LEFT JOIN transactions t ON t.category_id = c.id AND t.replaced_by_id IS NULL
       GROUP BY c.id ORDER BY c.name COLLATE NOCASE`,
    )
    .all() as (Omit<Category, 'countsAsFlow'> & { countsAsFlow: number })[]
  return rows.map((c) => ({ ...c, countsAsFlow: c.countsAsFlow === 1 }))
}

function requireCategory(db: Db, id: number): void {
  if (!db.prepare('SELECT 1 FROM categories WHERE id = ?').get(id)) {
    throw new AppError(404, 'That category does not exist.')
  }
}

/** Creates a category, or updates it when given an id. */
export function saveCategory(db: Db, c: z.output<typeof categorySchema>, id?: number): void {
  if (id !== undefined) requireCategory(db, id)
  if (db.prepare('SELECT 1 FROM categories WHERE name = ? COLLATE NOCASE AND id <> ?').get(c.name, id ?? 0)) {
    throw new AppError(409, `There's already a category called ${c.name}.`)
  }
  const values = [c.name, c.description, c.countsAsFlow ? 1 : 0]
  if (id === undefined) {
    db.prepare('INSERT INTO categories (name, description, counts_as_flow) VALUES (?, ?, ?)').run(...values)
  } else {
    db.prepare('UPDATE categories SET name = ?, description = ?, counts_as_flow = ? WHERE id = ?').run(...values, id)
  }
}

/** Its transactions go back to having no category, open to a new suggestion. */
export function deleteCategory(db: Db, id: number): void {
  requireCategory(db, id)
  db.transaction(() => {
    db.prepare(
      'UPDATE transactions SET category_id = NULL, category_source = NULL, category_confidence = NULL WHERE category_id = ?',
    ).run(id)
    db.prepare('DELETE FROM categories WHERE id = ?').run(id)
  })()
}

/** Records my own choice. Clearing a category is a choice too, so it's also marked manual. */
export function categorize(db: Db, transactionId: number, categoryId: number | null): void {
  if (categoryId !== null) requireCategory(db, categoryId)
  const { changes } = db
    .prepare("UPDATE transactions SET category_id = ?, category_source = 'manual', category_confidence = NULL WHERE id = ?")
    .run(categoryId, transactionId)
  if (!changes) throw new AppError(404, 'That transaction does not exist.')
}

/** For when the bank corrects a transaction: the new version keeps what I said about the old one. */
export function copyCategory(db: Db, from: number, to: number): void {
  db.prepare(
    `UPDATE transactions SET (merchant_id, category_id, category_source, category_confidence) =
       (SELECT merchant_id, category_id, category_source, category_confidence FROM transactions WHERE id = ?) WHERE id = ?`,
  ).run(from, to)
}
