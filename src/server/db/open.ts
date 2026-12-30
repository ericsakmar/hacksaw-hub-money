import Database from 'better-sqlite3'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Db = Database.Database

export const DB_FILE = 'money.db'
export const ORIGINALS_DIR = 'originals'

const MIGRATIONS = join(import.meta.dirname, 'migrations')

/** Opens the database in `dir`, creating the folder and tables if needed. */
export function openDb(dir: string): Db {
  mkdirSync(join(dir, ORIGINALS_DIR), { recursive: true, mode: 0o700 })
  const db = new Database(join(dir, DB_FILE))
  db.pragma('foreign_keys = ON')
  migrate(db)
  return db
}

export function migrate(db: Db): void {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  const done = db.pragma('user_version', { simple: true }) as number
  if (done > files.length) {
    throw new Error('This database was made by a newer version of the app.')
  }
  files.forEach((file, i) => {
    const version = i + 1
    if (Number(file.slice(0, 3)) !== version) throw new Error(`Migration out of order: ${file}`)
    if (version <= done) return
    db.transaction(() => {
      db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'))
      db.pragma(`user_version = ${version}`)
    })()
  })
}
