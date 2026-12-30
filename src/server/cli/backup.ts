import { resolve } from 'node:path'
import { backup } from '../backup.ts'
import { dataDir } from '../config.ts'

try {
  const parent = process.argv[2]
  const target = backup(dataDir(), parent ? resolve(parent) : undefined)
  console.log(`Backed up to ${target}`)
  console.log('To restore, copy that file into an empty DATA_DIR and name it money.db.')
} catch (e) {
  console.error(`Backup failed: ${(e as Error).message}`)
  process.exit(1)
}
