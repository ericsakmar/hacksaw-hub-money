import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { backup } from '../backup.ts'
import { dataDir } from '../config.ts'
import { openExisting } from '../db/open.ts'
import { createMcp } from '../mcp.ts'

// A chat app starts this and talks to it over stdin and stdout, so nothing else may print to stdout.
const ALLOW = '--allow-changes'
const allowChanges = process.argv.includes(ALLOW)

if (process.stdin.isTTY) {
  const config = { command: process.execPath, args: [import.meta.filename, ...(allowChanges ? [ALLOW] : [])] }
  console.log('Add this to the "mcpServers" part of your chat app\'s mcp.json:\n')
  console.log(`"hacksaw-hub-money": ${JSON.stringify(config, null, 2)}\n`)
  console.log(allowChanges ? 'This lets the model make changes. It backs up the database first.' : `This is read-only. For changes, run: npm run mcp -- ${ALLOW}`)
  console.log('Use a model that runs on this computer. With a cloud model, your bank data goes to its maker.')
  process.exit(0)
}

try {
  const dir = dataDir()
  const db = openExisting(dir, { readonly: !allowChanges })
  let backedUp = false
  const beforeChange = () => {
    if (!backedUp) console.error(`Backed up to ${backup(dir)}`)
    backedUp = true
  }
  serveStdio(() => createMcp({ db, beforeChange: allowChanges ? beforeChange : undefined }), {
    onerror: (e) => console.error(e.message),
  })
} catch (e) {
  console.error((e as Error).message)
  process.exit(1)
}
