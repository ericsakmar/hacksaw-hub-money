import { resolve } from 'node:path'
import { backup } from '../backup.ts'
import { dataDir } from '../config.ts'

try {
  const parent = process.argv[2]
  const target = backup(dataDir(), parent ? resolve(parent) : undefined)
  console.log(`Backed up to ${target}`)
  console.log('To restore, copy the contents of that folder into an empty DATA_DIR.')
} catch (e) {
  console.error(`Backup failed: ${(e as Error).message}`)
  process.exit(1)
}
