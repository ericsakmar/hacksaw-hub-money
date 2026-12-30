import { readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { today } from '../../core/dates.ts'
import { inspectFile } from '../../core/inspect.ts'

const files = process.argv.slice(2)
if (!files.length) {
  console.error('Usage: npm run inspect <file> [more files]')
  process.exit(1)
}
// npm prints the command above this, including the file name
console.log('\n----- Safe to share from here down -----\n')
files.forEach((file, i) => {
  // The file name is left out because banks put account numbers in it.
  if (files.length > 1) console.log(`${i ? '\n' : ''}===== file ${i + 1} of ${files.length} =====`)
  console.log(inspectFile(readFileSync(file), basename(file), today(statSync(file).mtime)))
})
