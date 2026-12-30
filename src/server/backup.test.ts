import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createAccount, history } from './accounts.ts'
import { backup } from './backup.ts'
import { openDb } from './db/open.ts'
import { saveImport } from './imports.ts'

let root: string
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), 'hhm-backup-'))))
afterEach(() => rmSync(root, { recursive: true }))

test('a backup restores into an empty data folder', () => {
  const [dir, restored] = [join(root, 'data'), join(root, 'restored')]
  const db = openDb(dir)
  const accountId = createAccount(db, {
    name: 'Everyday', institution: null, kind: 'checking', updateMethod: 'import', updateUrl: null, closedOn: null, notes: null,
  })
  const file = readFileSync(join(import.meta.dirname, '../../fixtures/checking-ofx1.qfx'))
  saveImport(db, { name: 'a.qfx', bytes: file, downloadedOn: '2026-12-28' }, { accountId, resolutions: {}, confirmedAccount: false })

  const saved = backup(dir) // while the database is open
  expect(statSync(saved).mode & 0o777).toBe(0o600)
  mkdirSync(restored)
  cpSync(saved, join(restored, 'money.db'))
  const copy = openDb(restored)
  expect(history(copy, null, '2026-12-28')).toEqual(history(db, null, '2026-12-28'))
  copy.close()
  db.close()
})

test('never overwrites a backup, and cleans up after a failure', () => {
  const dir = join(root, 'data')
  expect(() => backup(dir)).toThrow('no database')
  openDb(dir).close()
  const now = new Date()
  const saved = backup(dir, undefined, now)
  const before = readFileSync(saved)
  expect(() => backup(dir, undefined, now)).toThrow('EEXIST')
  expect(readFileSync(saved)).toEqual(before)

  const broken = join(root, 'broken')
  mkdirSync(broken)
  cpSync(join(import.meta.dirname, 'backup.ts'), join(broken, 'money.db'))
  expect(() => backup(broken)).toThrow('not a database')
  expect(readdirSync(join(broken, 'backups'))).toEqual([])
})
