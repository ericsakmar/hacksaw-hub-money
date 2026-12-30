import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { today } from '../../core/dates.ts'
import { DEMO_PORT, DEMO_PREFIX } from '../config.ts'
import { openDb } from '../db/open.ts'
import { sampleFiles, seedCategories, seedManualAccounts } from '../demo.ts'

// Never the real data folder, whatever DATA_DIR says, and a port of its own.
const dir = mkdtempSync(join(tmpdir(), DEMO_PREFIX))
process.env.DATA_DIR = dir
process.env.PORT = String(DEMO_PORT)
delete process.env.DEV_WEB_PORT
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))

const db = openDb(dir)
seedManualAccounts(db, today())
seedCategories(db)
db.close()

const samples = join(import.meta.dirname, '../../../demo')
mkdirSync(samples, { recursive: true })
for (const { name, content } of sampleFiles(today())) writeFileSync(join(samples, name), content)

console.log('DEMO: everything here is made up, and is deleted when you stop it (Ctrl+C).')
console.log(`Sample files to import: ${samples}\n`)
await import('../index.ts')
