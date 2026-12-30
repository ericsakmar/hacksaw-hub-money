import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { accountDetail, createAccount, listAccounts } from './accounts.ts'
import { openDb } from './db/open.ts'
import { sampleFiles, seedManualAccounts } from './demo.ts'
import { previewImport, saveImport } from './imports.ts'

test.each(['2026-12-30', '2028-02-29'])('the sample files import cleanly on %s', (today) => {
  const dir = mkdtempSync(join(tmpdir(), 'hhm-demo-'))
  const db = openDb(dir)
  seedManualAccounts(db, today)
  expect(listAccounts(db, today).filter((a) => a.stale).map((a) => a.name)).toEqual(['Sample cash'])

  for (const { name, content } of sampleFiles(today)) {
    const kind = name.includes('card') ? 'credit' : name.includes('savings') ? 'savings' : 'checking'
    const accountId = createAccount(db, {
      name, institution: null, kind, updateMethod: 'import', updateUrl: null, closedOn: null, notes: null,
    })
    const file = { name, bytes: new TextEncoder().encode(content), downloadedOn: today }
    expect(previewImport(db, file, accountId)).toMatchObject({ warnings: [], conflicts: [] })
    saveImport(db, file, { accountId, resolutions: {}, confirmedAccount: false })
    const a = accountDetail(db, accountId, today)
    expect(a).toMatchObject({ issues: 0, stale: false, balanceAsOf: today })
    expect(Math.sign(a.balanceCents!)).toBe(kind === 'credit' ? -1 : 1)
  }
  db.close()
  rmSync(dir, { recursive: true })
})
