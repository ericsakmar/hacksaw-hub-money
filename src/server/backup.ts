import Database from 'better-sqlite3'
import { chmodSync, cpSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DB_FILE, ORIGINALS_DIR } from './db/open.ts'

/** Copies the database and originals into a new folder. Safe while the app is running. */
export function backup(dir: string, parent = join(dir, 'backups'), now = new Date()): string {
  const source = join(dir, DB_FILE)
  if (!existsSync(source)) throw new Error(`There's no database in ${dir}.`)

  const target = join(parent, `hacksaw-hub-money-${now.toISOString().slice(0, 19).replaceAll(':', '')}`)
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  mkdirSync(target, { mode: 0o700 }) // fails rather than overwrite an earlier backup

  const db = new Database(source, { readonly: true })
  try {
    db.prepare('VACUUM INTO ?').run(join(target, DB_FILE))
  } finally {
    db.close()
  }
  chmodSync(join(target, DB_FILE), 0o600)
  // After the database, so every import in the copy has its original
  cpSync(join(dir, ORIGINALS_DIR), join(target, ORIGINALS_DIR), { recursive: true })
  return target
}
