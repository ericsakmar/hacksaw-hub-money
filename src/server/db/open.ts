import Database from 'better-sqlite3'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Db = Database.Database

export const DB_FILE = 'money.db'

const MIGRATIONS = join(import.meta.dirname, 'migrations')

/** Opens the database in `dir`, creating the folder and tables if needed. */
export function openDb(dir: string): Db {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new Database(join(dir, DB_FILE))
  db.pragma('foreign_keys = ON')
  migrate(db)
  return db
}

/** Opens a database the app has already set up. Never creates or upgrades one. */
export function openExisting(dir: string, { readonly }: { readonly: boolean }): Db {
  const path = join(dir, DB_FILE)
  if (!existsSync(path)) throw new Error(`There's no database in ${dir}. Start the app once first.`)
  const db = new Database(path, { readonly })
  db.pragma('foreign_keys = ON')
  if (db.pragma('user_version', { simple: true }) !== migrationFiles().length) {
    db.close()
    throw new Error('The database is from a different version of the app. Start the app once first.')
  }
  return db
}

const migrationFiles = () => readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()

export function migrate(db: Db): void {
  const files = migrationFiles()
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
