import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createAccount, history } from './accounts.ts'
import { backup } from './backup.ts'
import { openDb } from './db/open.ts'
import { saveImport } from './imports.ts'

test('a backup restores into an empty data folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'hhm-backup-'))
  const [dir, restored] = [join(root, 'data'), join(root, 'restored')]
  const db = openDb(dir)
  const accountId = createAccount(db, {
    name: 'Everyday', institution: null, kind: 'checking', updateMethod: 'import', updateUrl: null, closedOn: null, notes: null,
  })
  const file = readFileSync(join(import.meta.dirname, '../../fixtures/checking-ofx1.qfx'))
  saveImport(db, dir, 'a.qfx', file, { accountId, resolutions: {}, confirmedAccount: false })

  cpSync(backup(dir), restored, { recursive: true }) // while the database is open
  const copy = openDb(restored)
  expect(history(copy, null, '2026-12-28')).toEqual(history(db, null, '2026-12-28'))
  const hash = copy.prepare('SELECT sha256 FROM imports').pluck().get()
  expect(readFileSync(join(restored, 'originals', `${hash}.qfx`))).toEqual(file)
  expect(() => backup(join(root, 'nowhere'))).toThrow('no database')

  copy.close()
  db.close()
  rmSync(root, { recursive: true })
})
