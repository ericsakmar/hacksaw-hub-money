import Database from 'better-sqlite3'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DB_FILE } from './db/open.ts'

/** Copies the database to a new file, and returns its path. Safe while the app is running. */
export function backup(dir: string, parent = join(dir, 'backups'), now = new Date()): string {
  const source = join(dir, DB_FILE)
  if (!existsSync(source)) throw new Error(`There's no database in ${dir}.`)

  const target = join(parent, `hacksaw-hub-money-${now.toISOString().slice(0, 19).replaceAll(':', '')}.db`)
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  // Starts empty so it's private from the first byte. Fails rather than overwrite an earlier backup.
  writeFileSync(target, '', { flag: 'wx', mode: 0o600 })

  try {
    const db = new Database(source, { readonly: true })
    try {
      db.prepare('VACUUM INTO ?').run(target)
    } finally {
      db.close()
    }
  } catch (e) {
    rmSync(target, { force: true })
    throw e
  }
  return target
}
