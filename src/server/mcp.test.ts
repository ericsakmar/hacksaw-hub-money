import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createAccount } from './accounts.ts'
import { categorize, listCategories, saveCategory } from './categories.ts'
import { openDb, openExisting, type Db } from './db/open.ts'
import { saveImport } from './imports.ts'
import { createMcp } from './mcp.ts'
import { addMerchant, listMerchants } from './merchants.ts'
import { listTransactions } from './transactions.ts'

let dir: string
let db: Db
let clients: Client[]
const beforeChange = vi.fn()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hhm-mcp-'))
  db = openDb(dir)
  clients = []
  beforeChange.mockReset()
  const accountId = createAccount(db, {
    name: 'Everyday', institution: null, kind: 'checking', updateMethod: 'import', updateUrl: null, closedOn: null, notes: null,
  })
  const file = readFileSync(join(import.meta.dirname, '../../fixtures/checking-ofx1.qfx'))
  saveImport(db, { name: 'a.qfx', bytes: file, downloadedOn: '2026-12-28' }, { accountId, resolutions: {}, confirmedAccount: false })
  for (const name of ['Food', 'Fun']) saveCategory(db, { name, description: null, countsAsFlow: true })
})
afterEach(async () => {
  await Promise.all(clients.map((c) => c.close()))
  db.close()
  rmSync(dir, { recursive: true })
})

async function connect(changes = true): Promise<Client> {
  const [near, far] = InMemoryTransport.createLinkedPair()
  await createMcp({ db, beforeChange: changes ? beforeChange : undefined }).connect(far)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(near)
  clients.push(client)
  return client
}
async function use(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args })
  const [block] = result.content as { text: string }[]
  return { text: block!.text, isError: !!result.isError }
}
const tx = (cents: number) => listTransactions(db, {}, 50, 0).transactions.find((t) => t.cents === cents)!
const category = (name: string) => listCategories(db).find((c) => c.name === name)!.id

test('without permission to change anything, only the reading tools exist', async () => {
  const client = await connect(false)
  const { tools } = await client.listTools()
  expect(tools.map((t) => t.name)).toEqual(['list_categories', 'list_unnamed_merchants', 'list_merchants', 'find_transactions', 'get_spending'])
  expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true)
  const outcome = await use(client, 'save_merchants', { merchants: [{ name: 'X', bankNames: ['EXAMPLE'] }] }).catch(() => ({ isError: true }))
  expect(outcome.isError).toBe(true)
  expect(listMerchants(db).merchants).toEqual([])
})

test('reads totals, and searches by text, date and category', async () => {
  const client = await connect(false)
  expect((await use(client, 'find_transactions', { text: 'example' })).text).toContain('2 transactions, total $906.75')
  expect((await use(client, 'find_transactions', { from: '2026-12-27', to: '2026-12-27' })).text).toContain('1 transaction, total')
  expect((await use(client, 'find_transactions', { text: '%' })).text).toContain('0 transactions')
  expect((await use(client, 'find_transactions', { category: 'none', limit: 1 })).text).toContain('3 transactions, total $900.00')
  expect((await use(client, 'find_transactions', { category: 'Nope' })).text).toContain('Use one of: Food, Fun, Transfer')
  expect((await use(client, 'list_unnamed_merchants')).text).toContain('EXAMPLE PAYROLL | 1 | $1,000.00')
  expect((await use(client, 'get_spending')).text).toContain('2026-12 | $100.00 | $1,000.00')
  expect(beforeChange).not.toHaveBeenCalled()
})

test('names merchants and sets their category, after a backup', async () => {
  const client = await connect()
  beforeChange.mockImplementation(() => expect(listMerchants(db).merchants).toEqual([]))
  const { text } = await use(client, 'save_merchants', {
    merchants: [
      { name: 'Grocer', bankNames: ['EXAMPLE GROCERY'], category: 'food' },
      { name: 'Ghost', bankNames: ['NOT THERE'], category: 'Food' },
      { name: 'Tea', bankNames: ['CORNER COFFEE'], category: 'Drinks' },
      { name: 'All', bankNames: ['&'] },
    ],
  })
  expect(beforeChange).toHaveBeenCalledOnce()
  expect(text).toContain('Saved 1\nGrocer: 1 transaction, category Food')
  expect(text).toContain('Not saved 3')
  expect(tx(-9325)).toMatchObject({ merchantName: 'Grocer', categoryId: category('Food'), categorySource: 'rule' })
  expect(db.prepare('SELECT source FROM merchant_aliases').pluck().all()).toEqual(['llm'])
})

test('changes nothing when the backup fails', async () => {
  const client = await connect()
  beforeChange.mockImplementation(() => { throw new Error('disk full') })
  expect(await use(client, 'add_categories', { categories: [{ name: 'New' }] })).toMatchObject({ isError: true })
  expect(listCategories(db).map((c) => c.name)).not.toContain('New')
})

test("can't change what I chose", async () => {
  const client = await connect()
  addMerchant(db, { name: 'Examples', patterns: ['EXAMPLE'], categoryId: category('Fun') })
  // Not the category of my merchant
  const linked = await use(client, 'save_merchants', { merchants: [{ name: 'examples', bankNames: ['CORNER COFFEE'], category: 'Food' }] })
  expect(linked.text).toContain('3 transactions, category Fun (already set, so not changed)')
  // Not which merchant a transaction belongs to, even with a longer match
  const taken = await use(client, 'save_merchants', { merchants: [{ name: 'Work', bankNames: ['EXAMPLE PAYROLL'], category: 'Food' }] })
  expect(taken).toMatchObject({ isError: true, text: expect.stringContaining('take transactions away from Examples') })
  // Not a category I picked, or cleared
  categorize(db, tx(-675).id, category('Fun'))
  categorize(db, tx(-9325).id, null)
  const picked = await use(client, 'categorize_transactions', {
    transactions: [tx(-675), tx(-9325), { id: 999 }].map((t) => ({ id: t.id, category: 'Food' })),
  })
  expect(picked).toMatchObject({ isError: true, text: expect.stringContaining('Not saved 3') })
  expect([tx(-675).categoryId, tx(-9325).categoryId]).toEqual([category('Fun'), null])
})

test("a single transaction's category outlasts its merchant's, but not mine", async () => {
  const client = await connect()
  await use(client, 'categorize_transactions', { transactions: [{ id: tx(-9325).id, category: 'Fun' }] })
  expect(tx(-9325)).toMatchObject({ categoryId: category('Fun'), categorySource: 'llm' })
  addMerchant(db, { name: 'Examples', patterns: ['EXAMPLE'], categoryId: category('Food') })
  expect([tx(-9325).categoryId, tx(100000).categoryId]).toEqual([category('Fun'), category('Food')])
  categorize(db, tx(-9325).id, category('Food'))
  expect(tx(-9325).categorySource).toBe('manual')
})

test('only opens a database that is ready, and read-only means it', () => {
  expect(() => openExisting(join(dir, 'nowhere'), { readonly: true })).toThrow('no database')
  const reader = openExisting(dir, { readonly: true })
  expect(() => reader.exec('DELETE FROM transactions')).toThrow('readonly')
  reader.close()
  db.pragma('user_version = 1')
  expect(() => openExisting(dir, { readonly: false })).toThrow('different version')
})
