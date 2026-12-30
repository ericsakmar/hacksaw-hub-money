import { serve } from '@hono/node-server'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createApp } from './app.ts'
import { allowedPorts, dataDir, HOST, port } from './config.ts'
import { openDb } from './db/open.ts'

const dir = dataDir()
const webRoot = join(import.meta.dirname, '../../dist')
const dev = !!process.env.DEV_WEB_PORT
const db = openDb(dir)
const app = createApp({ db, dir, ports: allowedPorts(), webRoot: existsSync(webRoot) ? webRoot : undefined })

const server = serve({ fetch: app.fetch, hostname: HOST, port: port() }, () => {
  console.log(`Data folder: ${dir}`)
  console.log(`Hacksaw Hub Money: http://localhost:${dev ? process.env.DEV_WEB_PORT : port()}`)
  if (!dev && !existsSync(webRoot)) console.log('The web app is not built yet. Run "npm run build" first.')
})
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port()} is in use. Is the app already running?` : e)
  process.exit(1)
})
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    db.close()
    process.exit(0)
  })
}
